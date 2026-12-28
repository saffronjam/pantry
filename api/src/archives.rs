use super::*;
use auth::User;
use axum::{
    Extension,
    body::Bytes,
    extract::{Path, Query},
    routing::post,
};
use std::{
    collections::HashSet,
    io::{self, BufWriter, Read, Write},
    os::unix::fs::MetadataExt,
    time::{Duration, Instant},
};
use storage::{attachment, check_version, copy_name, resolve};
use tokio::sync::{Semaphore, mpsc};
use tokio_stream::wrappers::ReceiverStream;
use zip::{CompressionMethod, ZipWriter, write::FullFileOptions};

pub fn routes() -> Router<App> {
    Router::new()
        .route("/archives", post(prepare))
        .route("/archives/{id}", get(download))
}

#[derive(Deserialize)]
struct Item {
    path: String,
    version: String,
}

struct Pending {
    expires: Instant,
    items: Vec<Item>,
    single_folder: bool,
}

pub struct Archives {
    pending: Mutex<HashMap<(String, String), Pending>>,
    streams: Arc<Semaphore>,
}

impl Archives {
    pub fn new() -> Self {
        Self {
            pending: Mutex::default(),
            streams: Arc::new(Semaphore::new(2)),
        }
    }
}

// Post the selection separately so long lists don't end up in the URL and the
// browser can stream the attachment straight to disk with a normal GET.
async fn prepare(
    State(app): State<App>,
    Extension(u): Extension<User>,
    Json(items): Json<Vec<Item>>,
) -> Api {
    if items.is_empty() || items.len() > 100 {
        return Err(BAD);
    }
    let permit = app
        .listings
        .clone()
        .acquire_owned()
        .await
        .map_err(|_| INTERNAL)?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let mut single_folder = false;
        for item in &items {
            let (root, path) = resolve(&app, &u, &item.path, false)?;
            if path.is_empty() {
                return Err(BAD);
            }
            let file = root.open(path)?;
            check_version(&file, Some(&item.version))?;
            single_folder = items.len() == 1 && file.metadata()?.is_dir();
        }
        u.current(&app.db())?;
        let mut pending = app.archives.pending.lock().unwrap();
        let now = Instant::now();
        pending.retain(|_, entry| entry.expires > now);
        if pending.len() >= 32 {
            return Err(Error(
                StatusCode::TOO_MANY_REQUESTS,
                "Too many pending downloads",
            ));
        }
        let id = token();
        pending.insert(
            (u.sid, id.clone()),
            Pending {
                expires: now + Duration::from_secs(60),
                items,
                single_folder,
            },
        );
        Ok(Json(json!({"id": id})))
    })
    .await
    .map_err(|_| INTERNAL)?
}

#[derive(Deserialize)]
struct Download {
    #[serde(default)]
    offset_minutes: i16,
}

fn download_folder(now: time::OffsetDateTime) -> String {
    let (h, m, s) = now.to_hms();
    format!("pantry-dl-{}-{h:02}{m:02}{s:02}", now.date())
}

async fn download(
    State(app): State<App>,
    Extension(u): Extension<User>,
    Path(id): Path<String>,
    Query(q): Query<Download>,
) -> Result<Response> {
    let offset =
        time::UtcOffset::from_whole_seconds(i32::from(q.offset_minutes) * 60).map_err(|_| BAD)?;
    let pending = app
        .archives
        .pending
        .lock()
        .unwrap()
        .remove(&(u.sid.clone(), id))
        .filter(|entry| entry.expires > Instant::now())
        .ok_or(MISSING)?;
    let items = pending.items;
    for item in &items {
        resolve(&app, &u, &item.path, false)?;
    }
    let permit = app
        .archives
        .streams
        .clone()
        .acquire_owned()
        .await
        .map_err(|_| INTERNAL)?;
    let now = time::OffsetDateTime::now_utc().to_offset(offset);
    // A single folder already supplies its own top-level directory.
    let parent = (!pending.single_folder).then(|| download_folder(now));
    let stem = parent
        .as_deref()
        .unwrap_or_else(|| items[0].path.rsplit('/').next().unwrap());
    let name = format!("{stem}.zip");
    let (tx, rx) = mpsc::channel(2);
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let mut out = BufWriter::with_capacity(128 * 1024, Chunks(&tx));
        if let Err(e) = write_archive(&app, &u, &items, parent.as_deref(), now, &mut out) {
            // An error after the headers must fail the download, not yield a partial ZIP.
            let _ = tx.blocking_send(Err(io::Error::other(e.1)));
        }
    });
    Ok(Response::builder()
        .header(header::CONTENT_TYPE, "application/zip")
        .header(header::CONTENT_DISPOSITION, attachment(&name))
        .body(Body::from_stream(ReceiverStream::new(rx)))
        .unwrap())
}

// Pause the writer when the browser falls behind and stop it on cancellation.
struct Chunks<'a>(&'a mpsc::Sender<io::Result<Bytes>>);
impl Write for Chunks<'_> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.0
            .blocking_send(Ok(Bytes::copy_from_slice(buf)))
            .map_err(|_| io::ErrorKind::BrokenPipe)?;
        Ok(buf.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

// Search results can include a folder and its descendants, or identical names
// from different locations. Only rename top-level entries in the latter case.
fn archive_roots(items: &[Item]) -> Result<Vec<(&Item, String)>> {
    let mut roots = Vec::new();
    let mut names = HashSet::new();
    let mut seen = HashSet::new();
    for item in items {
        let path = std::path::Path::new(&item.path);
        if !seen.insert(path)
            || items
                .iter()
                .any(|other| other.path != item.path && path.starts_with(&other.path))
        {
            continue;
        }
        let name = item.path.rsplit('/').next().unwrap();
        let mut top = name.to_owned();
        let mut n = 0;
        while !names.insert(top.clone()) {
            n += 1;
            top = copy_name(name, n, 255)?;
        }
        roots.push((item, top));
    }
    Ok(roots)
}

// ZIP's legacy date is local and rounds to two seconds. Also store the
// Unix timestamp so extractors can restore the exact second across zones.
fn timestamp(date: time::OffsetDateTime) -> Result<FullFileOptions<'static, 'static>> {
    let mut options = FullFileOptions::default();
    if let Ok(modified) = time::PrimitiveDateTime::new(date.date(), date.time()).try_into() {
        options = options.last_modified_time(modified);
    }
    if let Ok(seconds) = date.unix_timestamp().try_into() {
        options = options
            .with_extended_timestamp(Some(seconds), None, None)
            .map_err(|_| INTERNAL)?;
    }
    Ok(options)
}

fn options(
    name: &str,
    meta: &std::fs::Metadata,
    offset: time::UtcOffset,
) -> Result<FullFileOptions<'static, 'static>> {
    let mut options = match time::OffsetDateTime::from_unix_timestamp(meta.mtime()) {
        Ok(date) => timestamp(date.to_offset(offset))?,
        Err(_) => FullFileOptions::default(),
    };
    // Reserve room for DEFLATE overhead when choosing the ZIP64 header up front.
    options = options.large_file(meta.len() >= u32::MAX as u64 - 16 * 1024 * 1024);
    if meta.is_dir() || matches!(storage::kind(name), "video" | "image" | "audio") {
        Ok(options.compression_method(CompressionMethod::Stored))
    } else {
        Ok(options
            .compression_method(CompressionMethod::Deflated)
            .compression_level(Some(1)))
    }
}

fn write_archive(
    app: &App,
    u: &User,
    items: &[Item],
    parent: Option<&str>,
    now: time::OffsetDateTime,
    mut out: impl Write,
) -> Result<()> {
    let mut zip = ZipWriter::new_stream(&mut out);
    let prefix = if let Some(parent) = parent {
        zip.add_directory(parent, timestamp(now)?)
            .map_err(|_| INTERNAL)?;
        format!("{parent}/")
    } else {
        String::new()
    };
    for (item, top) in archive_roots(items)? {
        let (root, base) = resolve(app, u, &item.path, false)?;
        let mut stack = vec![base.to_owned()];
        while let Some(path) = stack.pop() {
            u.current(&app.db())?;
            let file = match root.open(&path) {
                // As in the listing, never follow links or include special files.
                Err(Error(StatusCode::FORBIDDEN, _)) if path != base => continue,
                result => result?,
            };
            let before = check_version(&file, (path == base).then_some(&item.version))?;
            let meta = file.metadata()?;
            let entry = format!("{prefix}{top}{}", &path[base.len()..]);
            let options = options(&entry, &meta, now.offset())?;
            if meta.is_dir() {
                zip.add_directory(entry, options).map_err(|_| INTERNAL)?;
                for child in root.children(&path)? {
                    stack.push(format!("{path}/{child}"));
                }
            } else {
                zip.start_file(entry, options).map_err(|_| INTERNAL)?;
                if io::copy(&mut (&file).take(meta.len()), &mut zip)? != meta.len() {
                    return Err(CONFLICT);
                }
            }
            check_version(&file, Some(&before))?;
        }
    }
    zip.finish().map_err(|_| INTERNAL)?;
    out.flush()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn download_folder_uses_local_date_and_zero_padded_time() {
        let utc = time::OffsetDateTime::from_unix_timestamp(23 * 3600 + 2 * 60 + 3).unwrap();
        let local = utc.to_offset(time::UtcOffset::from_hms(1, 0, 0).unwrap());
        assert_eq!(download_folder(local), "pantry-dl-1970-01-02-000203");
    }

    #[test]
    fn selection_preserves_distinct_roots_and_only_includes_descendants_once() {
        let items = [
            "media/shows/season/episode.mkv",
            "media/shows",
            "media/shows.txt",
            "media/shows",
            "files/shows.txt",
            "files/shows",
            "backups/more/shows.txt",
        ]
        .map(|path| Item {
            path: path.into(),
            version: String::new(),
        });
        let roots: Vec<_> = archive_roots(&items)
            .unwrap()
            .into_iter()
            .map(|(item, name)| (item.path.as_str(), name))
            .collect();
        assert_eq!(
            roots,
            [
                ("media/shows", "shows".into()),
                ("media/shows.txt", "shows.txt".into()),
                ("files/shows.txt", "shows (copy).txt".into()),
                ("files/shows", "shows (copy)".into()),
                ("backups/more/shows.txt", "shows (copy 2).txt".into()),
            ]
        );
    }
}
