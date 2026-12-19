use super::*;
use std::{fs::File, io::BufReader, process::Stdio, time::Duration};
use tokio::process::Command;

const MAX_BYTES: i64 = 128 * 1024 * 1024;
const TTL: i64 = 7 * 86400;

// Keep derived images out of account backups. Check the original file and
// location grants on every request, even when the image is already cached.
pub struct Cache(Mutex<Connection>);
impl Cache {
    pub fn open(path: PathBuf) -> rusqlite::Result<Self> {
        let db = Connection::open(path)?;
        db.execute_batch(
            "PRAGMA auto_vacuum=FULL;
          CREATE TABLE IF NOT EXISTS images (
            id TEXT PRIMARY KEY, touched INTEGER NOT NULL, bytes BLOB NOT NULL
          );
          CREATE INDEX IF NOT EXISTS by_access ON images(touched DESC);",
        )?;
        Ok(Self(Mutex::new(db)))
    }
    fn get(&self, id: &str) -> rusqlite::Result<Option<Vec<u8>>> {
        let db = self.0.lock().unwrap();
        let data = db
            .query_row("SELECT bytes FROM images WHERE id=?1", [id], |r| r.get(0))
            .optional()?;
        if data.is_some() {
            db.execute(
                "UPDATE images SET touched=?2 WHERE id=?1 AND touched<?2-3600",
                params![id, now()],
            )?;
        }
        Ok(data)
    }
    fn put(&self, id: &str, data: &[u8]) -> rusqlite::Result<()> {
        let db = self.0.lock().unwrap();
        db.execute(
            "INSERT OR REPLACE INTO images VALUES(?1,?2,?3)",
            params![id, now(), data],
        )?;
        let size: i64 = db.query_row("SELECT sum(length(bytes)) FROM images", [], |r| r.get(0))?;
        if size > MAX_BYTES {
            Self::trim(&db, MAX_BYTES * 9 / 10)?;
        }
        Ok(())
    }
    fn trim(db: &Connection, budget: i64) -> rusqlite::Result<()> {
        db.execute("DELETE FROM images WHERE touched<?1", [now() - TTL])?;
        db.execute("DELETE FROM images WHERE id IN (
          SELECT id FROM (SELECT id, sum(length(bytes)) OVER (ORDER BY touched DESC, rowid DESC) AS used FROM images)
          WHERE used>?1)",[budget])?;
        Ok(())
    }
    pub async fn maintain(app: App) {
        let mut timer = tokio::time::interval(Duration::from_secs(3600));
        loop {
            timer.tick().await;
            let server = app.clone();
            let _ = tokio::task::spawn_blocking(move || {
                if let Err(e) = Self::trim(&server.cache.0.lock().unwrap(), MAX_BYTES) {
                    eprintln!("Thumbnail cleanup failed: {e}");
                }
            })
            .await;
        }
    }
}

fn image_thumb(f: File) -> Result<Vec<u8>> {
    if f.metadata()?.len() > 32 * 1024 * 1024 {
        return Err(BAD);
    }
    let mut reader = image::ImageReader::new(BufReader::new(f)).with_guessed_format()?;
    let mut limits = image::Limits::default();
    limits.max_alloc = Some(96 * 1024 * 1024);
    limits.max_image_width = Some(12000);
    limits.max_image_height = Some(12000);
    reader.limits(limits);
    let thumb = reader.decode().map_err(|_| BAD)?.thumbnail(512, 320);
    let mut out = std::io::Cursor::new(Vec::new());
    thumb
        .write_to(&mut out, image::ImageFormat::Png)
        .map_err(|_| BAD)?;
    Ok(out.into_inner())
}

async fn frame(mut file: File) -> Result<Vec<u8>> {
    use std::io::{Seek, SeekFrom};
    // fd: keeps a regular file seekable, including MKVs and MP4s with a trailing index.
    // The decoder never receives a user-supplied filename or URL.
    for at in ["2", "0"] {
        file.seek(SeekFrom::Start(0))?;
        let child = Command::new("ffmpeg")
            .kill_on_drop(true)
            .env_clear()
            .args([
                "-nostdin",
                "-loglevel",
                "error",
                "-max_alloc",
                "100663296",
                "-protocol_whitelist",
                "fd",
                "-format_whitelist",
                "matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,ogg",
                "-probesize",
                "4194304",
                "-analyzeduration",
                "3000000",
                "-max_pixels",
                "36000000",
                "-threads",
                "1",
                "-ss",
                at,
                "-i",
                "fd:",
                "-map",
                "0:V:0",
                "-frames:v",
                "1",
                "-filter_threads",
                "1",
                "-vf",
                "scale=512:320:force_original_aspect_ratio=decrease",
                "-c:v",
                "mjpeg",
                "-pix_fmt",
                "yuvj420p",
                "-threads",
                "1",
                "-q:v",
                "5",
                "-f",
                "image2pipe",
                "pipe:1",
            ])
            .stdin(Stdio::from(file.try_clone()?))
            .stderr(Stdio::null())
            .stdout(Stdio::piped())
            .spawn()?;
        let output = child.wait_with_output().await?;
        if output.status.success() && output.stdout.starts_with(&[0xff, 0xd8]) {
            return Ok(output.stdout);
        }
    }
    Err(BAD)
}

pub async fn render(
    app: App,
    user: auth::User,
    file: File,
    tag: String,
    video: bool,
) -> Result<Response> {
    let id = hash(&format!("v1:{video}:{tag}"));
    let permit = app
        .thumbs
        .clone()
        .acquire_owned()
        .await
        .map_err(|_| INTERNAL)?;
    let server = app.clone();
    let key = id.clone();
    let cached = tokio::task::spawn_blocking(move || server.cache.get(&key).ok().flatten())
        .await
        .map_err(|_| INTERNAL)?;
    let data = if let Some(bytes) = cached {
        bytes
    } else {
        let source = file.try_clone()?;
        let bytes = if video {
            tokio::time::timeout(Duration::from_secs(10), frame(source))
                .await
                .map_err(|_| BAD)??
        } else {
            tokio::task::spawn_blocking(move || {
                let _permit = permit;
                image_thumb(source)
            })
            .await
            .map_err(|_| INTERNAL)??
        };
        if storage::version(&file)? != tag {
            return Err(CONFLICT);
        }
        let server = app.clone();
        tokio::task::spawn_blocking(move || {
            if let Err(e) = server.cache.put(&id, &bytes) {
                eprintln!("Thumbnail cache write failed: {e}");
            }
            bytes
        })
        .await
        .map_err(|_| INTERNAL)?
    };
    user.current(&app.db())?;
    if storage::version(&file)? != tag {
        return Err(CONFLICT);
    }
    Ok((
        [(
            header::CONTENT_TYPE,
            if video { "image/jpeg" } else { "image/png" },
        )],
        data,
    )
        .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn retain_recent_images_within_budget() {
        let cache = Cache::open(":memory:".into()).unwrap();
        cache.put("expired", &[0; 2]).unwrap();
        cache.put("older", &[1; 5]).unwrap();
        cache.put("recent", &[2; 5]).unwrap();
        {
            let db = cache.0.lock().unwrap();
            db.execute("UPDATE images SET touched=0 WHERE id='expired'", [])
                .unwrap();
            Cache::trim(&db, 100).unwrap();
        }
        assert!(cache.get("expired").unwrap().is_none());
        Cache::trim(&cache.0.lock().unwrap(), 5).unwrap();
        assert!(cache.get("older").unwrap().is_none());
        assert_eq!(cache.get("recent").unwrap().unwrap(), [2; 5]);
    }
}
