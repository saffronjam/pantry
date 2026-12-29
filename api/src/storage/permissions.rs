use super::*;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Change {
    path: String,
    version: String,
    mode: u32,
    #[serde(default)]
    recursive: bool,
}

pub(super) async fn change(
    State(app): State<App>,
    Extension(u): Extension<User>,
    Json(q): Json<Change>,
) -> Api {
    // Pantry needs to be able to list and enter the directory after saving.
    if q.mode > 0o777 || q.mode & 0o500 != 0o500 {
        return Err(BAD);
    }
    // Keep writes serialized until the walk ends, even if the client disconnects.
    let guard = app.writes.clone().lock_owned().await;
    tokio::task::spawn_blocking(move || {
        let _guard = guard;
        let (root, path) = resolve(&app, &u, &q.path, true)?;
        split(path)?;
        let folder = root.open(path)?;
        let meta = folder.metadata()?;
        if !meta.is_dir() {
            return Err(BAD);
        }
        if meta.uid() != rustix::process::geteuid().as_raw() {
            return Err(Error(
                StatusCode::FORBIDDEN,
                "Pantry does not own this folder.",
            ));
        }
        // A stale edit must still consume its one-time verification.
        u.fresh(&app.db())?;
        if metadata_version(&meta) != q.version {
            return Err(Error(
                StatusCode::PRECONDITION_FAILED,
                "Folder changed. Close this window and reopen permissions.",
            ));
        }
        if q.recursive {
            apply_contents(&folder, q.mode, 0)
                .and_then(|_| set_mode(&folder, q.mode, 0o777))
                .map_err(|_| Error(
                    StatusCode::CONFLICT,
                    "Could not update all permissions. Check for links or restricted items. Some changes may already apply.",
                ))?;
        } else {
            set_mode(&folder, q.mode, 0o777)?;
        }
        Ok(Json(json!({})))
    })
    .await
    .map_err(|_| INTERNAL)?
}

// Descend from the checked handle, so a renamed folder or replacement symlink
// cannot redirect the operation. Only the selected folder gets owner changes.
fn apply_contents(folder: &File, mode: u32, depth: u32) -> Result<()> {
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
            apply_contents(&child, mode, depth + 1)?;
            set_mode(&child, mode, 0o077)?;
        } else {
            // Enter is a directory permission. Never turn a data file into a program.
            set_mode(&child, mode, 0o066)?;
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

        apply_contents(&handle, 0o555, 0).unwrap();
        assert_eq!(mode(&folder), 0o2755);
        assert_eq!(mode(&file), 0o754);
        apply_contents(&handle, 0o700, 0).unwrap();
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
            apply_contents(&handle, 0o777, 0).unwrap();
            assert_eq!(mode(&private), before);
        }
        let outside = dir.path().join("outside");
        fs::write(&outside, "").unwrap();
        let before = mode(&outside);
        let link = folder.join("link");
        symlink(&outside, &link).unwrap();
        assert!(apply_contents(&handle, 0o777, 0).is_err());
        fs::remove_file(&link).unwrap();
        fs::hard_link(&outside, &link).unwrap();
        assert!(apply_contents(&handle, 0o777, 0).is_err());
        assert_eq!(mode(&outside), before);
    }
}
