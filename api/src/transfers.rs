use super::*;
use auth::User;
use axum::{
    Extension,
    body::Bytes,
    extract::{DefaultBodyLimit, FromRequest, Path, Query},
    routing::head,
};
use std::io::{Read, Seek, SeekFrom, Write};
use storage::{Root, resolve, version};

pub fn routes() -> Router<App> {
    Router::new()
        .route("/transfers", get(list).post(create))
        .route(
            "/transfers/{id}",
            head(offset)
                .patch(append)
                .delete(cancel)
                .layer(DefaultBodyLimit::max(8 * 1024 * 1024)),
        )
}
#[derive(Deserialize)]
struct Begin {
    dest: String,
    #[serde(default)]
    source: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    version: String,
    #[serde(default, rename = "uploadKey")]
    upload_key: Option<String>,
}
struct Transfer {
    id: String,
    owner: String,
    source: String,
    dest: String,
    size: u64,
    offset: u64,
    status: String,
    epoch: i64,
    version: String,
}

fn copy_path(dest: &str, n: usize) -> Result<String> {
    let (parent, name) = dest.rsplit_once('/').ok_or(BAD)?;
    let copy = storage::copy_name(name, n, 4096 - parent.len() - 1)?;
    Ok(format!("{parent}/{copy}"))
}

fn find(db: &Connection, id: &str) -> rusqlite::Result<Transfer> {
    db.query_row(
        "SELECT id,owner,source,dest,size,offset,status,epoch,version FROM transfers WHERE id=?1",
        [id],
        |r| {
            Ok(Transfer {
                id: r.get(0)?,
                owner: r.get(1)?,
                source: r.get(2)?,
                dest: r.get(3)?,
                size: r.get::<_, i64>(4)? as u64,
                offset: r.get::<_, i64>(5)? as u64,
                status: r.get(6)?,
                epoch: r.get(7)?,
                version: r.get(8)?,
            })
        },
    )
}
impl Transfer {
    fn temp(&self) -> String {
        format!(".pantry/{}", self.id)
    }
    fn check<'a>(&'a self, app: &'a App, u: &User) -> Result<(&'a Root, &'a str)> {
        if self.owner != u.id || self.epoch != u.epoch {
            return Err(DENIED);
        }
        u.current(&app.db())?;
        if !self.source.is_empty() {
            resolve(app, u, &self.source, false)?;
        }
        resolve(app, u, &self.dest, true)
    }
    fn publish(&self, app: &App, u: &User) -> Result<String> {
        // Pick the final name at publication. Every attempt uses RENAME_NOREPLACE,
        // including when another writer finished while we were receiving chunks.
        let (r, mut path) = self.check(app, u)?;
        let temp = self.temp();
        let mut dest = self.dest.clone();
        let mut n = 0;
        loop {
            match r.rename(&temp, path) {
                Ok(()) => return Ok(dest),
                Err(Error(StatusCode::CONFLICT, _)) if self.source.is_empty() && n < 1000 => {
                    n += 1;
                    dest = copy_path(&self.dest, n)?;
                    (_, path) = resolve(app, u, &dest, true)?;
                }
                Err(e) => return Err(e),
            }
        }
    }
    fn complete_upload(&self, app: &App, u: &User, file: &std::fs::File) -> Result<()> {
        // Use the destination folder, never the private staging directory.
        let (root, path) = self.check(app, u)?;
        let policy = settings::defaults(&app.db())?;
        let mode = root.creation_mode(path, policy)?;
        storage::set_creation_mode(file, mode)?;
        file.sync_all()?;
        self.complete(app, u)
    }
    fn complete(&self, app: &App, u: &User) -> Result<()> {
        let dest = self.publish(app, u)?;
        // Directory copies have no upfront size. Their byte count comes from tick().
        app.db().execute(
            "UPDATE transfers SET status='done',updated=?1,dest=?3,
                size=max(size,offset),offset=max(size,offset) WHERE id=?2",
            params![now(), self.id, dest],
        )?;
        Ok(())
    }
}
#[derive(Deserialize)]
struct History {
    page: Option<u32>,
}

async fn list(
    State(app): State<App>,
    Extension(u): Extension<User>,
    Query(history): Query<History>,
) -> Api {
    const PAGE_SIZE: i64 = 200;
    let mut db = app.db();
    let tx = db.transaction()?;
    u.current(&tx)?;
    // Apply current location grants before counting and paging. In particular,
    // a removed mount must not leave a page full of invisible history.
    let locations = |write| {
        let ids: Vec<_> = app
            .roots
            .keys()
            .filter(|id| resolve(&app, &u, id, write).is_ok())
            .collect();
        serde_json::to_string(&ids)
    };
    let writable = locations(true)?;
    let readable = locations(false)?;
    const VISIBLE: &str = "owner=?1 AND epoch=?2
        AND substr(dest,1,instr(dest,'/')-1) IN (SELECT value FROM json_each(?3))
        AND (source='' OR substr(source,1,instr(source,'/')-1) IN (SELECT value FROM json_each(?4)))";
    let completed: i64 = tx.query_row(
        &format!("SELECT count(*) FROM transfers WHERE status='done' AND {VISIBLE}"),
        params![u.id, u.epoch, writable, readable],
        |r| r.get(0),
    )?;
    let pages = (completed + PAGE_SIZE - 1) / PAGE_SIZE;
    let page = i64::from(history.page.unwrap_or_default()).min((pages - 1).max(0));
    // Only completed history is paged, so unfinished jobs remain reachable.
    let mut stmt = tx.prepare(&format!(
        "SELECT id,source,dest,size,offset,status,version FROM transfers
         WHERE (status<>'done' AND {VISIBLE}) OR rowid IN (
             SELECT rowid FROM transfers WHERE status='done' AND {VISIBLE}
             ORDER BY updated DESC, rowid DESC LIMIT ?5 OFFSET ?6
         ) ORDER BY updated DESC, rowid DESC",
    ))?;
    let mut out = vec![];
    let mut rows = stmt.query(params![
        u.id,
        u.epoch,
        writable,
        readable,
        PAGE_SIZE,
        page * PAGE_SIZE
    ])?;
    while let Some(row) = rows.next()? {
        let source: String = row.get(1)?;
        let dest: String = row.get(2)?;
        if resolve(&app, &u, &dest, true).is_ok()
            && (source.is_empty() || resolve(&app, &u, &source, false).is_ok())
        {
            let id: String = row.get(0)?;
            let offset = app.uploads.offset(&id, row.get::<_, i64>(4)? as u64);
            out.push(json!({
                "id":id, "source":source, "dest":dest,
                "size":row.get::<_,i64>(3)?, "offset":offset,
                "status":row.get::<_,String>(5)?, "version":row.get::<_,String>(6)?
            }));
        }
    }
    if history.page.is_none() {
        return Ok(Json(Value::Array(out)));
    }
    Ok(Json(
        json!({"jobs":out, "completed":completed, "page":page, "pages":pages}),
    ))
}
async fn create(
    State(app): State<App>,
    Extension(u): Extension<User>,
    Json(q): Json<Begin>,
) -> Api {
    let _write = app.writes.lock().await;
    u.current(&app.db())?;
    let (r, p) = resolve(&app, &u, &q.dest, true)?;
    if p.is_empty() {
        return Err(DENIED);
    }
    if q.version.len() > 256 || q.size > i64::MAX as u64 {
        return Err(BAD);
    }
    if !q.source.is_empty() && r.open(p).is_ok() {
        return Err(CONFLICT);
    }
    let parent = p.rsplit_once('/').map_or("", |x| x.0);
    if !r.open(parent)?.metadata()?.is_dir() {
        return Err(BAD);
    }
    // A lost response to POST can be retried, including zero-byte uploads
    // that may already have been published under a collision-free name.
    let id = if let Some(key) = &q.upload_key {
        if key.is_empty() || key.len() > 128 || !q.source.is_empty() {
            return Err(BAD);
        }
        let id = hash(&serde_json::to_string(&(
            &u.id, u.epoch, key, &q.dest, q.size, &q.version,
        ))?);
        let existing = find(&app.db(), &id).optional()?;
        if let Some(existing) = existing {
            existing.check(&app, &u)?;
            if existing.size == 0 && existing.status != "done" {
                existing.complete_upload(&app, &u, &r.writer(&existing.temp())?)?;
            }
            return Ok(Json(
                json!({"id":id, "offset":app.uploads.offset(&id, existing.offset)}),
            ));
        }
        id
    } else {
        token()
    };
    let mut t = Transfer {
        id,
        owner: u.id.clone(),
        source: q.source,
        dest: q.dest,
        size: q.size,
        offset: 0,
        status: "upload".into(),
        epoch: u.epoch,
        version: q.version,
    };
    if !t.source.is_empty() {
        if t.dest.starts_with(&format!("{}/", t.source)) {
            return Err(BAD);
        }
        let (src, path) = resolve(&app, &u, &t.source, false)?;
        if path.is_empty() {
            return Err(DENIED);
        }
        let file = src.open(path)?;
        t.size = if file.metadata()?.is_file() {
            file.metadata()?.len()
        } else {
            0
        };
        t.version = version(&file)?;
        t.status = "queued".into();
    }
    if t.source.is_empty() {
        r.create(&t.temp())?;
    }
    let inserted = app.db().execute(
        "INSERT INTO transfers VALUES(?1,?2,?3,?4,?5,0,?6,?7,?8,?9)",
        params![
            t.id,
            t.owner,
            t.source,
            t.dest,
            t.size as i64,
            t.status,
            now(),
            t.epoch,
            t.version
        ],
    );
    if let Err(e) = inserted {
        if t.source.is_empty() {
            let _ = r.remove(&t.temp());
        }
        return Err(e.into());
    }
    if t.source.is_empty() && t.size == 0 {
        t.complete_upload(&app, &u, &r.writer(&t.temp())?)?;
    }
    Ok(Json(json!({"id":t.id,"offset":0})))
}
fn progress(t: &Transfer, code: u16) -> Response {
    Response::builder()
        .status(code)
        .header("upload-offset", t.offset)
        .header("upload-length", t.size)
        .header("tus-resumable", "1.0.0")
        .body(Body::empty())
        .unwrap()
}
async fn offset(
    State(app): State<App>,
    Extension(u): Extension<User>,
    Path(id): Path<String>,
) -> Result<Response> {
    let mut t = find(&app.db(), &id)?;
    t.check(&app, &u)?;
    t.offset = app.uploads.offset(&id, t.offset);
    Ok(progress(&t, 200))
}

const CHECKPOINT: u64 = 64 * 1024 * 1024;

async fn append(
    State(app): State<App>,
    Extension(u): Extension<User>,
    Path(id): Path<String>,
    h: HeaderMap,
    request: Request,
) -> Result<Response> {
    let offset = h
        .get("upload-offset")
        .and_then(|v| v.to_str().ok()?.parse::<u64>().ok())
        .ok_or(BAD)?;
    if h.get("content-type")
        .is_none_or(|v| v != "application/offset+octet-stream")
    {
        return Err(BAD);
    }
    let buffered = h.get("upload-mode").is_some_and(|v| v == "buffered");
    let slot = app.uploads.acquire().await;
    let bytes = Bytes::from_request(request, &app)
        .await
        .map_err(|e| Error(e.status(), "Cannot read upload chunk"))?;
    if bytes.is_empty() {
        return Err(BAD);
    }
    // Hold the lock through the offset update even if the HTTP client
    // goes away. A retry or cancellation must never race a detached write.
    let guard = app.writes.clone().lock_owned().await;
    drop(slot);
    tokio::task::spawn_blocking(move || {
        let _guard = guard;
        let mut t = find(&app.db(), &id)?;
        let (r, _) = t.check(&app, &u)?;
        if t.status != "upload"
            || offset != app.uploads.offset(&id, t.offset)
            || offset > t.size
            || bytes.len() as u64 > t.size - offset
        {
            return Err(CONFLICT);
        }
        let end = offset + bytes.len() as u64;
        let mut f = r.writer(&t.temp())?;
        let length = f.metadata()?.len();
        if length < offset {
            return Err(Error(StatusCode::CONFLICT, "Incomplete staging file"));
        }
        // Only a checkpoint is authoritative after a restart. Discard any
        // tail left by an interrupted write before replacing it.
        if length > offset {
            f.set_len(offset)?;
        }
        f.seek(SeekFrom::Start(offset))?;
        f.write_all(&bytes)?;
        if !buffered || end == t.size || end - t.offset >= CHECKPOINT {
            if end == t.size {
                t.complete_upload(&app, &u, &f)?;
            } else {
                f.sync_data()?;
                app.db().execute(
                    "UPDATE transfers SET offset=?1,updated=?2 WHERE id=?3",
                    params![end as i64, now(), id],
                )?;
            }
            app.uploads.forget(&id);
        } else {
            app.uploads.buffered(&id, end);
        }
        t.offset = end;
        Ok(progress(&t, 204))
    })
    .await
    .map_err(|_| INTERNAL)?
}
async fn cancel(
    State(app): State<App>,
    Extension(u): Extension<User>,
    Path(id): Path<String>,
) -> Api {
    let _write = app.writes.lock().await;
    let t = find(&app.db(), &id)?;
    let (r, _) = t.check(&app, &u)?;
    app.db()
        .execute("DELETE FROM transfers WHERE id=?1", [&id])?;
    app.uploads.forget(&id);
    if t.status != "done" && t.status != "running" && r.open(&t.temp()).is_ok() {
        r.remove(&t.temp())?
    }
    Ok(Json(json!({})))
}

// Only the worker publishes copies. Partial trees stay in the private staging directory.
struct CopyJob<'a> {
    app: &'a App,
    t: &'a Transfer,
    u: &'a User,
    source: &'a Root,
    dest: &'a Root,
    mode: u32,
}
impl CopyJob<'_> {
    fn tick(&self, n: usize) -> Result<()> {
        let db = self.app.db();
        self.u.current(&db)?;
        if db.execute(
            "UPDATE transfers SET offset=offset+?1,updated=?2 WHERE id=?3 AND status='running'",
            params![n as i64, now(), self.t.id],
        )? != 1
        {
            return Err(CONFLICT);
        }
        Ok(())
    }
    fn copy(&self, from: &str, to: &str, depth: u32) -> Result<()> {
        if depth > 128 {
            return Err(BAD);
        }
        self.tick(0)?;
        let mut src = self.source.open(from)?;
        let prior = version(&src)?;
        if depth == 0 && prior != self.t.version {
            return Err(CONFLICT);
        }
        if src.metadata()?.is_dir() {
            // Build privately, then apply the destination mode bottom-up.
            self.dest
                .mkdir(to, settings::Permissions::Static { mode: 0o700 })?;
            for name in self.source.children(from)? {
                self.copy(
                    &format!("{from}/{name}"),
                    &format!("{to}/{name}"),
                    depth + 1,
                )?;
            }
            storage::set_creation_mode(&self.dest.open(to)?, self.mode)?;
        } else {
            let mut dest = self.dest.create(to)?;
            let mut buf = vec![0; 1024 * 1024];
            loop {
                let n = src.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                dest.write_all(&buf[..n])?;
                self.tick(n)?;
            }
            storage::set_creation_mode(&dest, self.mode)?;
            dest.sync_all()?;
        }
        if prior != version(&src)? {
            return Err(CONFLICT);
        }
        Ok(())
    }
}
fn run(app: &App, t: &Transfer) -> Result<()> {
    let grants: String =
        app.db()
            .query_row("SELECT grants FROM users WHERE id=?1", [&t.owner], |r| {
                r.get(0)
            })?;
    let u = User {
        id: t.owner.clone(),
        epoch: t.epoch,
        grants: serde_json::from_str(&grants)?,
        sid: String::new(),
        name: String::new(),
    };
    let (dest, path) = t.check(app, &u)?;
    let policy = settings::defaults(&app.db())?;
    let mode = dest.creation_mode(path, policy)?;
    let (source, p) = resolve(app, &u, &t.source, false)?;
    if dest.open(&t.temp()).is_ok() {
        dest.remove(&t.temp())?
    }
    CopyJob {
        app,
        t,
        u: &u,
        source,
        dest,
        mode,
    }
    .copy(p, &t.temp(), 0)?;
    let _write = app.writes.blocking_lock();
    if find(&app.db(), &t.id)?.status != "running" {
        return Err(CONFLICT);
    }
    t.complete(app, &u)
}
fn next(app: &App) -> Result<bool> {
    let t = {
        let db = app.db();
        let id: Option<String> = db
            .query_row(
                "SELECT id FROM transfers WHERE status='queued' ORDER BY updated LIMIT 1",
                [],
                |r| r.get(0),
            )
            .optional()?;
        let Some(id) = id else { return Ok(false) };
        db.execute(
            "UPDATE transfers SET status='running',offset=0 WHERE id=?1",
            [&id],
        )?;
        find(&db, &id)?
    };
    if run(app, &t).is_err() {
        if let Some(root) = app.roots.get(t.dest.split('/').next().unwrap())
            && root.access() == "write"
            && root.open(&t.temp()).is_ok()
        {
            let _ = root.remove(&t.temp());
        }
        app.db()
            .execute("UPDATE transfers SET status='failed' WHERE id=?1", [&t.id])?;
    }
    Ok(true)
}
pub async fn worker(app: App) {
    let _ = app.db().execute(
        "UPDATE transfers SET status='queued' WHERE status='running'",
        [],
    );
    loop {
        let server = app.clone();
        if !matches!(
            tokio::task::spawn_blocking(move || next(&server)).await,
            Ok(Ok(true))
        ) {
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::copy_path;

    #[test]
    fn duplicate_names_preserve_folders_extensions_and_dotfiles() {
        for (name, expected) in [
            ("photos/film.jpg", "photos/film (copy).jpg"),
            ("build.tar.gz", "build.tar (copy).gz"),
            (".env", ".env (copy)"),
            ("notes", "notes (copy)"),
        ] {
            assert_eq!(
                copy_path(&format!("media/{name}"), 1).unwrap(),
                format!("media/{expected}")
            );
        }
        let path = copy_path(&format!("media/{}.txt", "猫".repeat(83)), 2).unwrap();
        assert!(path.ends_with(" (copy 2).txt"));
        assert!(path.trim_start_matches("media/").len() <= 255);
    }
}
