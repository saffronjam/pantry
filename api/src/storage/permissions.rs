use super::*;
use std::collections::HashSet;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Target {
    path: String,
    version: String,
}

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub(super) enum Change {
    // Keep the original request shape for existing tabs.
    Single {
        path: String,
        version: String,
        mode: u32,
        #[serde(default)]
        recursive: bool,
    },
    Selection {
        items: Vec<Target>,
        mode: u32,
        #[serde(default = "all_bits")]
        mask: u32,
        #[serde(default)]
        recursive: bool,
    },
}

fn all_bits() -> u32 {
    0o777
}

pub(super) async fn change(
    State(app): State<App>,
    Extension(u): Extension<User>,
    Json(q): Json<Change>,
) -> Api {
    let (items, mode, mask, recursive) = match q {
        Change::Single {
            path,
            version,
            mode,
            recursive,
        } => (vec![Target { path, version }], mode, 0o777, recursive),
        Change::Selection {
            items,
            mode,
            mask,
            recursive,
        } => (items, mode, mask, recursive),
    };
    if items.is_empty() || items.len() > 100 || mode > 0o777 || mask == 0 || mask > 0o777 {
        return Err(BAD);
    }
    // Keep writes serialized until the walk ends, even if the client disconnects.
    let guard = app.writes.clone().lock_owned().await;
    tokio::task::spawn_blocking(move || {
        let _guard = guard;
        let mut paths = HashSet::new();
        let mut folders = None;
        let mut handles = Vec::with_capacity(items.len());
        // Pin every target before changing anything. Trust the opened types, not filenames.
        for item in &items {
            if !paths.insert(item.path.as_str()) {
                return Err(BAD);
            }
            let (root, path) = resolve(&app, &u, &item.path, true)?;
            split(path)?;
            let file = root.open(path)?;
            let meta = file.metadata()?;
            if *folders.get_or_insert(meta.is_dir()) != meta.is_dir() {
                return Err(Error(StatusCode::BAD_REQUEST, "Select only files or only folders."));
            }
            if meta.uid() != rustix::process::geteuid().as_raw() {
                return Err(Error(StatusCode::FORBIDDEN, "Pantry must own every selected item."));
            }
            if meta.is_file() && meta.mode() & 0o6000 != 0 {
                return Err(DENIED);
            }
            // Pantry opens files for reading and needs to list and enter folders.
            let required = if meta.is_dir() { 0o500 } else { 0o400 };
            let next = (meta.mode() & !mask) | (mode & mask);
            if next & required != required || (recursive && !meta.is_dir()) {
                return Err(BAD);
            }
            handles.push(file);
        }
        // A stale edit must still consume its one-time verification.
        u.fresh(&app.db())?;
        for (item, file) in items.iter().zip(&handles) {
            if version(file)? != item.version {
                return Err(Error(
                    StatusCode::PRECONDITION_FAILED,
                    "An item changed. Close this window and reopen permissions.",
                ));
            }
        }
        for (item, file) in items.iter().zip(&handles) {
            // Search results can include a selected folder and one of its descendants.
            let walk = recursive && !item.path.match_indices('/').any(|(i, _)| paths.contains(&item.path[..i]));
            let result = if walk {
                apply_contents(file, mode, mask, 0)
            } else {
                Ok(())
            }.and_then(|_| set_mode(file, mode, mask));
            if let Err(error) = result {
                return Err(if recursive || items.len() > 1 {
                    Error(
                        StatusCode::CONFLICT,
                        "Could not update all permissions. Check for links or restricted items. Some changes may already apply.",
                    )
                } else {
                    error
                });
            }
        }
        Ok(Json(json!({})))
    })
    .await
    .map_err(|_| INTERNAL)?
}

// Descend from the checked handle, so a renamed folder or replacement symlink
// cannot redirect the operation. Only the selected folder gets owner changes.
fn apply_contents(folder: &File, mode: u32, mask: u32, depth: u32) -> Result<()> {
    if depth > 128 {
        return Err(BAD);
    }
    for entry in fs::Dir::read_from(folder)? {
        let entry = entry?;
        let name = entry.file_name().to_str().map_err(|_| BAD)?;
        if matches!(name, "." | ".." | ".pantry" | ".zfs") {
            continue;
        }
        if !valid(name) {
            return Err(BAD);
        }
        let child = Root::open_at(folder, name, O::RDONLY, Mode::empty())?;
        if child.metadata()?.is_dir() {
            apply_contents(&child, mode, mask, depth + 1)?;
            set_mode(&child, mode, mask & 0o077)?;
        } else {
            // Enter is a directory permission. Never turn a data file into a program.
            set_mode(&child, mode, mask & 0o066)?;
        }
    }
    Ok(())
}

pub(super) fn set_mode(file: &File, mode: u32, mask: u32) -> Result<()> {
    let meta = file.metadata()?;
    let old = meta.mode() & 0o7777;
    let new = (old & !mask) | (mode & mask);
    if new == old {
        return Ok(());
    }
    if meta.uid() != rustix::process::geteuid().as_raw()
        || (meta.is_file() && (meta.nlink() != 1 || old & 0o6000 != 0))
    {
        return Err(DENIED);
    }
    fs::fchmod(file, Mode::from_raw_mode(new))?;
    if file.metadata()?.mode() & 0o7777 != new {
        return Err(Error(
            StatusCode::CONFLICT,
            "The filesystem did not apply the requested permissions.",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        os::unix::fs::{PermissionsExt, symlink},
        path::Path,
    };

    fn mode(path: &Path) -> u32 {
        path.metadata().unwrap().mode() & 0o7777
    }

    #[test]
    fn contents_preserve_owners_special_bits_and_file_execution() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("season");
        fs::create_dir(&folder).unwrap();
        let file = folder.join("script");
        fs::write(&file, "").unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o710)).unwrap();
        fs::set_permissions(&folder, fs::Permissions::from_mode(0o2700)).unwrap();
        let handle = File::open(dir.path()).unwrap();

        apply_contents(&handle, 0o004, 0o004, 0).unwrap();
        assert_eq!(mode(&folder), 0o2704);
        assert_eq!(mode(&file), 0o714);
        apply_contents(&handle, 0o555, 0o777, 0).unwrap();
        assert_eq!(mode(&folder), 0o2755);
        assert_eq!(mode(&file), 0o754);
        apply_contents(&handle, 0o700, 0o777, 0).unwrap();
        assert_eq!(mode(&folder), 0o2700);
        assert_eq!(mode(&file), 0o710);
    }

    #[test]
    fn recursive_changes_cannot_follow_links_or_touch_private_entries() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("shows");
        fs::create_dir(&folder).unwrap();
        let handle = File::open(&folder).unwrap();
        for name in [".pantry", ".zfs"] {
            let private = folder.join(name);
            fs::create_dir(&private).unwrap();
            let before = mode(&private);
            apply_contents(&handle, 0o777, 0o777, 0).unwrap();
            assert_eq!(mode(&private), before);
        }
        let outside = dir.path().join("outside");
        fs::write(&outside, "").unwrap();
        let before = mode(&outside);
        let link = folder.join("link");
        symlink(&outside, &link).unwrap();
        assert!(apply_contents(&handle, 0o777, 0o777, 0).is_err());
        fs::remove_file(&link).unwrap();
        fs::hard_link(&outside, &link).unwrap();
        assert!(apply_contents(&handle, 0o777, 0o777, 0).is_err());
        assert_eq!(mode(&outside), before);
    }
}
