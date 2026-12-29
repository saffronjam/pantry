use super::*;
use auth::User;
use axum::{Extension, extract::Query, routing::post};
use rustix::fs::{self, AtFlags, Mode, OFlags as O, ResolveFlags as R};
use std::{fs::File, os::unix::fs::MetadataExt};
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio_util::io::ReaderStream;

mod permissions;

pub fn routes() -> Router<App> {
    Router::new()
        .route("/files", get(list).post(mutate))
        .route("/permissions", post(permissions::change))
        .route("/usage", get(usage))
        .route("/content", get(content))
        .route("/thumbnail", get(thumbnail))
        .route("/inspect", get(inspect))
        .route("/marks", post(mark))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Location {
    id: String,
    name: String,
    path: PathBuf,
    access: String,
    #[serde(default)]
    default: bool,
}
pub struct Root {
    dir: File,
    pub name: String,
    write: bool,
    order: usize,
    default: bool,
}
pub fn roots(c: &Config) -> anyhow::Result<HashMap<String, Root>> {
    anyhow::ensure!(
        c.locations.iter().filter(|l| l.default).count() <= 1,
        "Only one location can be the default"
    );
    let mut roots = HashMap::new();
    let mut paths = vec![
        c.database
            .parent()
            .ok_or_else(|| anyhow::anyhow!("Database directory missing"))?
            .canonicalize()?,
    ];
    for (order, l) in c.locations.iter().enumerate() {
        let path = l.path.canonicalize()?;
        anyhow::ensure!(
            path == l.path
                && path.is_absolute()
                && path.is_dir()
                && !paths
                    .iter()
                    .any(|p| path.starts_with(p) || p.starts_with(&path)),
            "Invalid or overlapping location {}",
            l.id
        );
        anyhow::ensure!(
            !l.id.is_empty()
                && l.id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
                && !["home", "starred", "recent", "trash"].contains(&l.id.as_str()),
            "Invalid location ID"
        );
        anyhow::ensure!(
            matches!(l.access.as_str(), "read-only" | "read-write"),
            "Invalid access"
        );
        let r = Root {
            dir: File::open(&path)?,
            write: l.access == "read-write",
            name: l.name.clone(),
            order,
            default: l.default,
        };
        r.open("")
            .map_err(|_| anyhow::anyhow!("Cannot safely open {}", l.id))?;
        if r.write {
            match fs::mkdirat(&r.dir, ".pantry", Mode::from_raw_mode(0o700)) {
                Ok(()) | Err(rustix::io::Errno::EXIST) => {}
                Err(e) => return Err(e.into()),
            }
            let meta = r
                .open(".pantry")
                .map_err(|_| anyhow::anyhow!("Unsafe staging directory"))?
                .metadata()?;
            anyhow::ensure!(
                meta.is_dir() && meta.mode() & 0o077 == 0,
                "Private staging directory required"
            );
        }
        paths.push(path);
        anyhow::ensure!(
            roots.insert(l.id.clone(), r).is_none(),
            "Duplicate location"
        );
    }
    anyhow::ensure!(!roots.is_empty(), "No locations configured");
    Ok(roots)
}
pub fn locations(app: &App, u: &User, preference: Option<&str>) -> Vec<Value> {
    let mut roots: Vec<_> = app
        .roots
        .iter()
        .filter(|(id, _)| u.grants.contains_key(*id))
        .collect();
    roots.sort_by_key(|(_, r)| r.order);
    // Choose only among the user's grants, even after a location is removed.
    let home = roots
        .iter()
        .find(|(id, _)| Some(id.as_str()) == preference)
        .or_else(|| roots.iter().find(|(_, r)| r.default))
        .or_else(|| roots.first())
        .map(|(id, _)| *id);
    roots
        .iter()
        .map(|(id, r)| {
            let stat = fs::fstatvfs(&r.dir).ok();
            let writable = r.write && u.grants[*id] == "write";
            json!({
                "id": id, "name": r.name, "default": home == Some(*id),
                "access": if writable { "write" } else { "read" },
                "capacity": stat.as_ref().map(|s| s.f_blocks * s.f_frsize),
                "free": stat.map(|s| s.f_bavail * s.f_frsize)
            })
        })
        .collect()
}
fn valid(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 255
        && !matches!(s, "." | ".." | ".pantry" | ".zfs")
        && !s.contains(['\\', '/'])
        && !s.chars().any(char::is_control)
}
pub fn copy_name(name: &str, n: usize, limit: usize) -> Result<String> {
    let suffix = if n == 1 {
        " (copy)".into()
    } else {
        format!(" (copy {n})")
    };
    // Keep dotfiles intact and leave space for the suffix even at the path limits.
    let limit = limit.min(255).checked_sub(suffix.len()).ok_or(BAD)?;
    let (stem, ext) = name
        .rfind('.')
        .filter(|&i| i > 0 && i < name.len() - 1 && name.len() - i < limit)
        .map_or((name, ""), |i| name.split_at(i));
    let stem = &stem[..stem.floor_char_boundary(limit - ext.len())];
    Ok(format!("{stem}{suffix}{ext}"))
}
pub fn resolve<'a, 'b>(
    app: &'a App,
    u: &User,
    path: &'b str,
    write: bool,
) -> Result<(&'a Root, &'b str)> {
    if path.len() > 4096 || !path.split('/').all(valid) {
        return Err(BAD);
    }
    let (id, rel) = path.split_once('/').unwrap_or((path, ""));
    let r = app.roots.get(id).ok_or(DENIED)?;
    let access = u.grants.get(id).ok_or(DENIED)?;
    if write && (!r.write || access != "write") {
        return Err(DENIED);
    }
    Ok((r, rel))
}
fn split(path: &str) -> Result<(&str, &str)> {
    if path.is_empty() {
        return Err(DENIED);
    }
    Ok(path.rsplit_once('/').unwrap_or(("", path)))
}
pub fn version(f: &File) -> Result<String> {
    Ok(metadata_version(&f.metadata()?))
}
fn metadata_version(m: &std::fs::Metadata) -> String {
    hash(&format!(
        "{}:{}:{}:{}:{}",
        m.dev(),
        m.ino(),
        m.size(),
        m.ctime(),
        m.ctime_nsec()
    ))
}
fn creation_mode(parent: &File, policy: settings::Permissions) -> Result<u32> {
    Ok(match policy {
        settings::Permissions::Parent {} => parent.metadata()?.mode() & 0o777,
        settings::Permissions::Static { mode } => mode,
    })
}

pub fn set_creation_mode(file: &File, folder_mode: u32) -> Result<()> {
    // The Enter column controls traversal, never execution of uploaded data.
    let mode = if file.metadata()?.is_dir() {
        folder_mode
    } else {
        folder_mode & 0o666
    };
    permissions::set_mode(file, mode, 0o777)
}

impl Root {
    pub fn access(&self) -> &'static str {
        if self.write { "write" } else { "read" }
    }
    fn open_at(dir: &File, path: &str, flags: O, mode: Mode) -> Result<File> {
        let f: File = fs::openat2(
            dir,
            if path.is_empty() { "." } else { path },
            flags | O::CLOEXEC | O::NONBLOCK | O::NOCTTY,
            mode,
            R::BENEATH | R::NO_SYMLINKS | R::NO_XDEV,
        )?
        .into();
        let m = f.metadata()?;
        if !(m.is_dir() || m.is_file() && m.nlink() == 1) {
            return Err(DENIED);
        }
        Ok(f)
    }
    pub fn open(&self, path: &str) -> Result<File> {
        Self::open_at(&self.dir, path, O::RDONLY, Mode::empty())
    }
    pub fn create(&self, path: &str) -> Result<File> {
        Self::open_at(
            &self.dir,
            path,
            O::CREATE | O::EXCL | O::WRONLY,
            Mode::from_raw_mode(0o600),
        )
    }
    pub fn writer(&self, path: &str) -> Result<File> {
        Self::open_at(&self.dir, path, O::WRONLY, Mode::empty())
    }
    pub fn creation_mode(&self, path: &str, policy: settings::Permissions) -> Result<u32> {
        let parent = self.open(split(path)?.0)?;
        creation_mode(&parent, policy)
    }

    pub fn mkdir(&self, path: &str, policy: settings::Permissions) -> Result<()> {
        let (dir, name) = split(path)?;
        let parent = self.open(dir)?;
        let mode = creation_mode(&parent, policy)?;
        fs::mkdirat(&parent, name, Mode::from_raw_mode(0o700))?;
        let folder = Self::open_at(&parent, name, O::RDONLY | O::DIRECTORY, Mode::empty())?;
        // Set the exact requested bits even under a restrictive process umask.
        permissions::set_mode(&folder, mode, 0o777)
    }
    pub fn rename(&self, from: &str, to: &str) -> Result<()> {
        let (a, b) = split(from)?;
        let (c, d) = split(to)?;
        fs::renameat_with(
            self.open(a)?,
            b,
            self.open(c)?,
            d,
            fs::RenameFlags::NOREPLACE,
        )?;
        Ok(())
    }
    pub fn remove(&self, path: &str) -> Result<()> {
        let (dir, name) = split(path)?;
        let f = self.open(path)?;
        let is_dir = f.metadata()?.is_dir();
        if is_dir {
            for entry in fs::Dir::read_from(&f)? {
                let entry = entry?;
                let child = entry.file_name().to_str().map_err(|_| BAD)?;
                if child == "." || child == ".." {
                    continue;
                }
                if !valid(child) {
                    return Err(DENIED);
                }
                self.remove(&format!("{path}/{child}"))?;
            }
        }
        fs::unlinkat(
            self.open(dir)?,
            name,
            if is_dir {
                AtFlags::REMOVEDIR
            } else {
                AtFlags::empty()
            },
        )?;
        Ok(())
    }
    pub fn children(&self, path: &str) -> Result<Vec<String>> {
        let mut names = vec![];
        for item in fs::Dir::read_from(self.open(path)?)? {
            let entry = item?;
            if let Ok(name) = entry.file_name().to_str()
                && valid(name)
            {
                names.push(name.to_owned())
            }
        }
        Ok(names)
    }
}
#[derive(Deserialize, Default)]
#[serde(default)]
struct List {
    path: String,
    q: String,
    sort: u8,
    reverse: bool,
    filter: String,
    offset: usize,
}
pub fn kind(name: &str) -> &'static str {
    match name
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "avif" | "bmp" => "image",
        "mp3" | "aac" | "flac" | "m4a" | "oga" | "ogg" | "wav" | "opus" => "audio",
        "mp4" | "webm" | "mov" | "m4v" | "mkv" | "ogv" => "video",
        "pdf" => "pdf",
        "txt" | "log" | "csv" | "tsv" | "ndjson" | "jsonl" | "srt" | "vtt" => "text",
        "json" | "md" | "rs" | "ts" | "tsx" | "js" | "jsx" | "css" | "html" | "svg" | "xml"
        | "py" | "java" | "c" | "h" | "cpp" | "go" | "yaml" | "yml" | "toml" | "ini" | "sql"
        | "rb" | "sh" | "kt" | "php" | "swift" | "cs" | "lua" | "scala" | "diff" | "dockerfile" => {
            "code"
        }
        _ => "other",
    }
}
type Marks = HashMap<String, (bool, bool)>;
fn entry(file: &File, path: &str, marks: &Marks) -> Result<Value> {
    let (parent, name) = path.rsplit_once('/').ok_or(BAD)?;
    let m = file.metadata()?;
    let (starred, pinned) = marks.get(path).copied().unwrap_or_default();
    let kind = if m.is_dir() { "folder" } else { kind(name) };
    let color = ["amber", "green", "purple", "coral", "blue"]
        [name.bytes().fold(0usize, |x, b| x + b as usize) % 5];
    Ok(json!({
        "id":path, "name":name, "parent":parent, "size":m.len(), "kind":kind,
        "time":m.mtime()*1000, "version":metadata_version(&m),
        "starred":starred, "pinned":pinned, "color":color,
        "uid":m.uid(), "gid":m.gid(), "mode":m.mode() & 0o7777,
        "owned":m.uid() == rustix::process::geteuid().as_raw(),
    }))
}
async fn list(State(app): State<App>, Extension(u): Extension<User>, Query(q): Query<List>) -> Api {
    let permit = app
        .listings
        .clone()
        .acquire_owned()
        .await
        .map_err(|_| INTERNAL)?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        listing(&app, &u, q)
    })
    .await
    .map_err(|_| INTERNAL)?
}
// Keep filesystem capacity separate from allocated space under a granted root.
// Only walk metadata on explicit request. Large trees return a partial ranking.
async fn usage(
    State(app): State<App>,
    Extension(u): Extension<User>,
    Query(q): Query<Read>,
) -> Api {
    let permit = app
        .listings
        .clone()
        .acquire_owned()
        .await
        .map_err(|_| INTERNAL)?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let (root, path) = resolve(&app, &u, &q.path, false)?;
        if !path.is_empty() {
            return Err(BAD);
        }
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(3);
        let mut left = 25_000;
        let mut partial = false;
        let mut sizes = HashMap::<String, u64>::new();
        let mut stack = vec![String::new()];
        'scan: while let Some(dir) = stack.pop() {
            let Ok(handle) = root.open(&dir) else {
                partial = true;
                continue;
            };
            for entry in fs::Dir::read_from(handle)? {
                if left == 0 || std::time::Instant::now() >= deadline {
                    partial = true;
                    break 'scan;
                }
                left -= 1;
                let entry = entry?;
                let Ok(name) = entry.file_name().to_str() else {
                    continue;
                };
                if !valid(name) {
                    continue;
                }
                let child = if dir.is_empty() {
                    name.to_owned()
                } else {
                    format!("{dir}/{name}")
                };
                if child.len() + q.path.len() + 1 > 4096 {
                    partial = true;
                    continue;
                }
                let Ok(file) = root.open(&child) else {
                    continue;
                };
                let meta = file.metadata()?;
                if meta.is_dir() {
                    stack.push(child);
                } else {
                    let key = child.split('/').next().unwrap();
                    *sizes.entry(key.to_owned()).or_default() += meta.blocks() * 512;
                }
            }
        }
        let mut items: Vec<_> = sizes.into_iter().collect();
        items.sort_unstable_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        items.truncate(3);
        u.current(&app.db())?;
        Ok(Json(json!({"items":items, "partial":partial})))
    })
    .await
    .map_err(|_| INTERNAL)?
}
fn type_label(row: &Value) -> &str {
    match row["kind"].as_str().unwrap_or_default() {
        "other" => "file",
        kind => kind,
    }
}

fn listing(app: &App, u: &User, q: List) -> Api {
    let marks: Marks = {
        let db = app.db();
        let mut s = db.prepare("SELECT path,starred,pinned FROM marks WHERE owner=?1")?;
        s.query_map([&u.id], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?))))?
            .collect::<rusqlite::Result<_>>()?
    };
    let mut items = Vec::new();
    let mut pins = Vec::new();
    let compare = |a: &Value, b: &Value| {
        let cmp = match q.sort {
            1 => a["name"].as_str().cmp(&b["name"].as_str()),
            2 => b["size"].as_u64().cmp(&a["size"].as_u64()),
            3 => type_label(a).cmp(type_label(b)),
            _ => b["time"].as_i64().cmp(&a["time"].as_i64()),
        }
        .then_with(|| a["id"].as_str().cmp(&b["id"].as_str()));
        if q.reverse { cmp.reverse() } else { cmp }
    };
    // Keep only the best matches through this page while walking large trees.
    let mut total = 0usize;
    let mut folders = 0usize;
    let keep = q.offset.saturating_add(100);
    let mut include = |row: Value| {
        if q.filter.is_empty() || q.filter == "all" || row["kind"] == q.filter {
            total += 1;
            folders += usize::from(row["kind"] == "folder");
            items.push(row);
            if items.len() > keep.saturating_add(1024) {
                items.select_nth_unstable_by(keep, compare);
                items.truncate(keep);
            }
        }
    };
    for (path, (star, pin)) in &marks {
        if (*pin || (*star && q.path == "starred"))
            && let Ok((root, p)) = resolve(app, u, path, false)
            && let Ok(f) = root.open(p)
        {
            let e = entry(&f, path, &marks)?;
            if *pin {
                pins.push(e.clone())
            }
            if *star && q.path == "starred" && q.q.is_empty() {
                include(e)
            }
        }
    }
    if q.path == "trash" && q.q.is_empty() {
        let db = app.db();
        let mut s = db.prepare("SELECT id,path FROM trash WHERE owner=?1")?;
        for pair in s.query_map([&u.id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })? {
            let (id, path) = pair?;
            if let Ok((root, _)) = resolve(app, u, &path, true)
                && let Ok(f) = root.open(&format!(".pantry/{id}"))
            {
                let mut e = entry(&f, &path, &marks)?;
                e["id"] = json!(id);
                e["trash"] = json!(true);
                include(e);
            }
        }
    } else if q.path != "starred" || !q.q.is_empty() {
        let query = q.q.trim().to_lowercase();
        let recursive = !query.is_empty() || q.path == "recent";
        let mut dirs = if recursive {
            u.grants
                .keys()
                .filter(|k| app.roots.contains_key(*k))
                .cloned()
                .collect()
        } else {
            vec![q.path.clone()]
        };
        while let Some(dir) = dirs.pop() {
            let (r, p) = resolve(app, u, &dir, false)?;
            for name in r.children(p)? {
                let id = format!("{dir}/{name}");
                let Ok(f) = r.open(id.split_once('/').unwrap().1) else {
                    continue;
                };
                if f.metadata()?.is_dir() && recursive {
                    dirs.push(id.clone());
                    if query.is_empty() {
                        continue;
                    }
                }
                if name.to_lowercase().contains(&query) {
                    include(entry(&f, &id, &marks)?)
                }
            }
        }
    }
    items.sort_by(compare);

    let items: Vec<_> = items.into_iter().skip(q.offset).take(100).collect();
    u.current(&app.db())?;
    Ok(Json(
        json!({"items":items,"total":total,"folders":folders,"pins":pins}),
    ))
}

#[derive(Deserialize)]
struct Change {
    action: String,
    path: String,
    #[serde(default)]
    dest: String,
}
async fn mutate(
    State(app): State<App>,
    Extension(u): Extension<User>,
    Json(q): Json<Change>,
) -> Api {
    let guard = app.writes.lock().await;
    let server = app.clone();
    let result = tokio::task::spawn_blocking(move || modify(&server, &u, q))
        .await
        .map_err(|_| INTERNAL)?;
    drop(guard);
    result
}
fn modify(app: &App, u: &User, q: Change) -> Api {
    let mut db = app.db();
    u.current(&db)?;
    let tx = db.transaction()?;
    let mut result = json!({});
    match q.action.as_str() {
        "restore" | "delete" => {
            let path: String = tx.query_row(
                "SELECT path FROM trash WHERE owner=?1 AND id=?2",
                params![u.id, q.path],
                |r| r.get(0),
            )?;
            let (r, p) = resolve(app, u, &path, true)?;
            let hidden = format!(".pantry/{}", q.path);
            if q.action == "delete" {
                u.fresh(&tx)?;
                r.remove(&hidden)?
            } else {
                r.rename(&hidden, p)?
            }
            tx.execute("DELETE FROM trash WHERE id=?1", [q.path])?;
        }
        "mkdir" | "move" | "trash" => {
            let (r, p) = resolve(app, u, &q.path, true)?;
            split(p)?;
            if q.action == "mkdir" {
                r.mkdir(p, settings::defaults(&tx)?)?
            } else {
                r.open(p)?;
                if q.action == "move" {
                    let (dest, to) = resolve(app, u, &q.dest, true)?;
                    if !std::ptr::eq(r, dest) {
                        return Err(Error(
                            StatusCode::BAD_REQUEST,
                            "Use Copy to transfer between locations",
                        ));
                    }
                    r.rename(p, to)?;
                    tx.execute("UPDATE OR REPLACE marks SET path=?2||substr(path,length(?1)+1) WHERE path=?1 OR instr(path,?1||'/')=1",params![q.path,q.dest])?;
                } else {
                    let id = token();
                    tx.execute(
                        "INSERT INTO trash(id,owner,path,created) VALUES(?1,?2,?3,?4)",
                        params![id, u.id, q.path, now()],
                    )?;
                    r.rename(p, &format!(".pantry/{id}"))?;
                    tx.execute(
                        "DELETE FROM marks WHERE path=?1 OR instr(path,?1||'/')=1",
                        [q.path],
                    )?;
                    result = json!({"id":id});
                }
            }
        }
        _ => return Err(BAD),
    }
    tx.commit()?;
    Ok(Json(result))
}
#[derive(Deserialize)]
struct Mark {
    path: String,
    starred: bool,
    pinned: bool,
}
async fn mark(State(app): State<App>, Extension(u): Extension<User>, Json(q): Json<Mark>) -> Api {
    let (r, p) = resolve(&app, &u, &q.path, false)?;
    if p.is_empty() {
        return Err(BAD);
    }
    let f = r.open(p)?;
    if q.pinned && !f.metadata()?.is_dir() {
        return Err(BAD);
    }
    let db = app.db();
    u.current(&db)?;
    db.execute(
        "INSERT OR REPLACE INTO marks VALUES(?1,?2,?3,?4)",
        params![u.id, q.path, q.starred, q.pinned],
    )?;
    Ok(Json(json!({})))
}

#[derive(Deserialize)]
struct Read {
    path: String,
    version: Option<String>,
    download: Option<u8>,
}
pub fn check_version(f: &File, expected: Option<&str>) -> Result<String> {
    let tag = version(f)?;
    if expected.is_some_and(|s| s != tag) {
        return Err(Error(
            StatusCode::PRECONDITION_FAILED,
            "File changed. Refresh and retry.",
        ));
    }
    Ok(tag)
}
fn read_file(app: &App, u: &User, q: &Read) -> Result<(File, String)> {
    let (r, p) = resolve(app, u, &q.path, false)?;
    let f = r.open(p)?;
    if !f.metadata()?.is_file() {
        return Err(BAD);
    }
    let tag = check_version(&f, q.version.as_deref())?;
    Ok((f, tag))
}
pub fn attachment(name: &str) -> String {
    let enc: String = name.bytes().map(|b| format!("%{b:02X}")).collect();
    format!("attachment; filename*=UTF-8''{enc}")
}
fn bytes(range: &str, size: u64) -> Option<(u64, u64)> {
    let (a, b) = range.strip_prefix("bytes=")?.split_once('-')?;
    if size == 0 {
        return None;
    }
    if a.is_empty() {
        let n = b.parse::<u64>().ok()?;
        return (n != 0).then_some((size.saturating_sub(n), size - 1));
    }
    let start = a.parse().ok()?;
    let end = if b.is_empty() {
        size - 1
    } else {
        b.parse::<u64>().ok()?.min(size - 1)
    };
    (start <= end).then_some((start, end))
}
async fn content(
    State(app): State<App>,
    Extension(u): Extension<User>,
    Query(q): Query<Read>,
    headers: HeaderMap,
) -> Result<Response> {
    let (file, tag) = read_file(&app, &u, &q)?;
    let size = file.metadata()?.len();
    let mut f = tokio::fs::File::from_std(file);
    let name = q.path.rsplit('/').next().unwrap();
    let mime = mime_guess::from_path(name)
        .first_or_octet_stream()
        .to_string();
    let inline = matches!(kind(name), "image" | "audio" | "video")
        && matches!(mime.split('/').next(), Some("audio" | "video" | "image"))
        && q.download.is_none();
    let mut res = Response::builder()
        .header("accept-ranges", "bytes")
        .header("etag", format!("\"{tag}\""))
        .header(
            "content-type",
            if inline {
                mime.as_str()
            } else {
                "application/octet-stream"
            },
        );
    if !inline {
        res = res.header("content-disposition", attachment(name));
    }
    let mut len = size;
    if let Some(raw) = headers.get("range") {
        let Some((start, end)) = bytes(raw.to_str().unwrap_or(""), size) else {
            return Ok(Response::builder()
                .status(416)
                .header("content-range", format!("bytes */{size}"))
                .body(Body::empty())
                .unwrap());
        };
        f.seek(std::io::SeekFrom::Start(start)).await?;
        len = end - start + 1;
        res = res
            .status(206)
            .header("content-range", format!("bytes {start}-{end}/{size}"));
    }
    Ok(res
        .header("content-length", len)
        .body(Body::from_stream(ReaderStream::new(f.take(len))))
        .unwrap())
}
async fn inspect(
    State(app): State<App>,
    Extension(u): Extension<User>,
    Query(q): Query<Read>,
) -> Api {
    let (file, _) = read_file(&app, &u, &q)?;
    let _permit = app.listings.acquire().await.map_err(|_| INTERNAL)?;
    let result = tokio::task::spawn_blocking(move || certificates::summary(file))
        .await
        .map_err(|_| INTERNAL)??;
    u.current(&app.db())?;
    Ok(Json(result))
}
async fn thumbnail(
    State(app): State<App>,
    Extension(u): Extension<User>,
    Query(q): Query<Read>,
) -> Result<Response> {
    let (f, tag) = read_file(&app, &u, &q)?;
    let video = match kind(&q.path) {
        "video" => true,
        "image" => false,
        _ => return Err(BAD),
    };
    thumbnails::render(app, u, f, tag, video).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;
    #[test]
    fn range_validation() {
        assert_eq!(bytes("bytes=1-3", 5), Some((1, 3)));
        assert_eq!(bytes("bytes=3-", 5), Some((3, 4)));
        assert_eq!(bytes("bytes=-12", 5), Some((0, 4)));
        for invalid in [
            "bytes=5-6",
            "bytes=-0",
            "bytes=4-2",
            "bytes=1-2,3-4",
            "unknown",
        ] {
            assert_eq!(bytes(invalid, 5), None)
        }
        assert_eq!(bytes("bytes=0-", 0), None)
    }
    #[test]
    fn private_and_noncanonical_components_are_rejected() {
        for v in [".", "..", "", "\\", "/", "a/b", "a\0b", ".pantry", ".zfs"] {
            assert!(!valid(v))
        }
        for v in ["år", "hello world", "🎙️", ".notes"] {
            assert!(valid(v))
        }
    }
    #[test]
    fn confined_directory_preserves_outside_files_and_destinations() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("media");
        std::fs::create_dir(&root).unwrap();
        let other = dir.path().join("outside");
        std::fs::write(&other, "unchanged").unwrap();
        symlink(dir.path(), root.join("link")).unwrap();
        std::fs::hard_link(&other, root.join("alias")).unwrap();
        let r = Root {
            dir: File::open(&root).unwrap(),
            name: "Test".into(),
            write: true,
            order: 0,
            default: false,
        };
        for path in ["../outside", "link/outside", "alias"] {
            assert!(r.open(path).is_err())
        }
        assert!(r.create("link/new").is_err());
        r.create("first").unwrap();
        r.create("second").unwrap();
        assert!(r.rename("first", "second").is_err());
        assert!(r.rename("first", "link/replacement").is_err());
        assert!(r.remove("link").is_err());
        assert!(r.open("first").is_ok());
        assert_eq!(std::fs::read_to_string(other).unwrap(), "unchanged")
    }
    #[test]
    fn deny_overlapping_or_missing_roots() {
        let d = tempfile::tempdir().unwrap();
        let config = Config {
            origin: "http://localhost".into(),
            listen: "127.0.0.1:8080".into(),
            database: d.path().join("app.db"),
            locations: vec![Location {
                id: "bad".into(),
                default: false,
                name: "Test".into(),
                path: d.path().into(),
                access: "read-only".into(),
            }],
        };
        assert!(roots(&config).is_err());
    }
}
