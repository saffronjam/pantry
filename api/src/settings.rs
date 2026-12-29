use super::*;
use auth::User;
use axum::Extension;
use tokio::sync::Notify;

pub fn routes() -> Router<App> {
    Router::new().route("/server-settings", get(settings).post(save))
}

// A NULL mode means use the destination parent. Existing installations
// keep the previous 0750 folder and 0640 file defaults.
pub fn init(db: &Connection) -> rusqlite::Result<()> {
    if !db.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('server_settings') WHERE name='creation_mode')",
        [], |r| r.get::<_, bool>(0),
    )? {
        db.execute_batch("ALTER TABLE server_settings ADD COLUMN creation_mode INTEGER DEFAULT 488 CHECK(creation_mode BETWEEN 0 AND 511)")?;
    }
    Ok(())
}

#[derive(Deserialize, serde::Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(tag = "source", rename_all = "lowercase", deny_unknown_fields)]
pub enum Permissions {
    Static { mode: u32 },
    Parent {},
}

pub fn defaults(db: &Connection) -> rusqlite::Result<Permissions> {
    db.query_row(
        "SELECT creation_mode FROM server_settings WHERE id=1",
        [],
        |row| {
            Ok(match row.get(0)? {
                Some(mode) => Permissions::Static { mode },
                None => Permissions::Parent {},
            })
        },
    )
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Settings {
    concurrent_uploads: Option<u8>,
    default_permissions: Option<Permissions>,
}

fn current(app: &App, db: &Connection) -> Api {
    Ok(Json(
        json!({"concurrentUploads":app.uploads.limit(),"defaultPermissions":defaults(db)?}),
    ))
}

async fn settings(State(app): State<App>) -> Api {
    current(&app, &app.db())
}

async fn save(
    State(app): State<App>,
    Extension(u): Extension<User>,
    Json(settings): Json<Settings>,
) -> Api {
    let mut db = app.db();
    if !u.is_admin(&db)? {
        return Err(DENIED);
    }
    if settings.concurrent_uploads.is_none() && settings.default_permissions.is_none() {
        return Err(BAD);
    }
    let limit = settings
        .concurrent_uploads
        .unwrap_or_else(|| app.uploads.limit());
    if !(1..=6).contains(&limit) {
        return Err(BAD);
    }
    let tx = db.transaction()?;
    // Upload-limit changes from older clients leave permission defaults alone.
    if let Some(policy) = settings.default_permissions {
        let mode = match policy {
            Permissions::Parent {} => None,
            Permissions::Static { mode } if mode <= 0o777 && mode & 0o500 == 0o500 => Some(mode),
            _ => return Err(BAD),
        };
        u.fresh(&tx)?;
        tx.execute(
            "UPDATE server_settings SET creation_mode=?1 WHERE id=1",
            [mode],
        )?;
    }
    tx.execute(
        "UPDATE server_settings SET concurrent_uploads=?1 WHERE id=1",
        [limit],
    )?;
    tx.commit()?;
    app.uploads.resize(limit);
    current(&app, &db)
}

// A permit covers receiving a chunk and waiting for the writer. Once a
// write starts the next body can arrive, even with a limit of one.
pub struct Uploads {
    // SQLite keeps only durable offsets. Buffered progress belongs to this
    // process and must disappear on restart, even if a longer file survives.
    received: Mutex<HashMap<String, u64>>,
    counts: Mutex<Counts>,
    ready: Notify,
}

struct Counts {
    limit: u8,
    active: u8,
}

pub struct Slot<'a>(&'a Uploads);

impl Uploads {
    pub fn load(db: &Connection) -> rusqlite::Result<Self> {
        let limit = db.query_row(
            "SELECT concurrent_uploads FROM server_settings WHERE id=1",
            [],
            |row| row.get(0),
        )?;
        Ok(Self {
            received: Mutex::default(),
            counts: Mutex::new(Counts { limit, active: 0 }),
            ready: Notify::new(),
        })
    }

    pub fn offset(&self, id: &str, durable: u64) -> u64 {
        self.received
            .lock()
            .unwrap()
            .get(id)
            .copied()
            .unwrap_or(durable)
            .max(durable)
    }

    pub fn buffered(&self, id: &str, offset: u64) {
        self.received.lock().unwrap().insert(id.to_owned(), offset);
    }

    pub fn forget(&self, id: &str) {
        self.received.lock().unwrap().remove(id);
    }

    pub fn limit(&self) -> u8 {
        self.counts.lock().unwrap().limit
    }

    fn resize(&self, limit: u8) {
        self.counts.lock().unwrap().limit = limit;
        self.ready.notify_waiters();
    }

    pub async fn acquire(&self) -> Slot<'_> {
        loop {
            let ready = self.ready.notified();
            {
                let mut counts = self.counts.lock().unwrap();
                if counts.active < counts.limit {
                    counts.active += 1;
                    return Slot(self);
                }
            }
            ready.await;
        }
    }
}

impl Drop for Slot<'_> {
    fn drop(&mut self) {
        self.0.counts.lock().unwrap().active -= 1;
        self.0.ready.notify_waiters();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::time::{Duration, timeout};

    #[test]
    fn permission_defaults_preserve_existing_limits_and_survive_restarts() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE server_settings(id INTEGER PRIMARY KEY, concurrent_uploads INTEGER);
             INSERT INTO server_settings VALUES (1,5);",
        )
        .unwrap();
        let origin = "https://example.test";
        auth::init(&mut db, origin).unwrap();
        assert_eq!(defaults(&db).unwrap(), Permissions::Static { mode: 0o750 });
        for (stored, expected) in [
            (None, Permissions::Parent {}),
            (Some(0o755), Permissions::Static { mode: 0o755 }),
        ] {
            db.execute("UPDATE server_settings SET creation_mode=?1", [stored])
                .unwrap();
            auth::init(&mut db, origin).unwrap();
            assert_eq!(defaults(&db).unwrap(), expected);
            assert_eq!(Uploads::load(&db).unwrap().limit(), 5);
        }
    }

    #[tokio::test]
    async fn resize_wakes_waiters_and_lets_active_uploads_finish() {
        let mut db = Connection::open_in_memory().unwrap();
        let origin = "https://example.test";
        auth::init(&mut db, origin).unwrap();
        assert_eq!(Uploads::load(&db).unwrap().limit(), 3);
        db.execute("UPDATE server_settings SET concurrent_uploads=1", [])
            .unwrap();
        auth::init(&mut db, origin).unwrap();
        let uploads = Uploads::load(&db).unwrap();
        let first = uploads.acquire().await;
        let mut next = std::pin::pin!(uploads.acquire());
        let tick = Duration::from_millis(10);
        assert!(timeout(tick, &mut next).await.is_err());
        uploads.resize(2);
        let second = timeout(tick, next).await.unwrap();
        uploads.resize(1);
        drop(first);
        assert!(timeout(tick, uploads.acquire()).await.is_err());
        drop(second);
        let _third = timeout(tick, uploads.acquire()).await.unwrap();
    }
}
