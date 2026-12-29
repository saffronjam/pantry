use super::*;
use auth::User;
use axum::Extension;
use tokio::sync::Notify;

pub fn routes() -> Router<App> {
    Router::new().route("/server-settings", get(settings).post(save))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Settings {
    concurrent_uploads: u8,
}

async fn settings(State(app): State<App>) -> Api {
    Ok(Json(json!({"concurrentUploads":app.uploads.limit()})))
}

async fn save(
    State(app): State<App>,
    Extension(u): Extension<User>,
    Json(settings): Json<Settings>,
) -> Api {
    let limit = settings.concurrent_uploads;
    let db = app.db();
    if !u.is_admin(&db)? {
        return Err(DENIED);
    }
    if !(1..=6).contains(&limit) {
        return Err(BAD);
    }
    db.execute(
        "UPDATE server_settings SET concurrent_uploads=?1 WHERE id=1",
        [limit],
    )?;
    app.uploads.resize(limit);
    Ok(Json(json!({"concurrentUploads":limit})))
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
