mod archives;
mod auth;
mod certificates;
mod settings;
mod storage;
mod thumbnails;
mod transfers;
use axum::{
    Json, Router,
    body::Body,
    extract::{Request, State},
    http::{HeaderMap, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
};
use include_dir::{Dir, include_dir};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};
use webauthn_rs::prelude::*;

type Result<T> = std::result::Result<T, Error>;
type Api = Result<Json<Value>>;
#[derive(Debug)]
struct Error(StatusCode, &'static str);
const BAD: Error = Error(StatusCode::BAD_REQUEST, "Invalid request");
const DENIED: Error = Error(StatusCode::FORBIDDEN, "Access denied");
const AUTH: Error = Error(StatusCode::UNAUTHORIZED, "Sign in with a passkey");
const CONFLICT: Error = Error(StatusCode::CONFLICT, "Already exists or changed");
const MISSING: Error = Error(StatusCode::NOT_FOUND, "Not found");
const INTERNAL: Error = Error(StatusCode::INTERNAL_SERVER_ERROR, "Operation failed");
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"error":self.1}))).into_response()
    }
}
impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        match e {
            rusqlite::Error::QueryReturnedNoRows => MISSING,
            rusqlite::Error::SqliteFailure(ref x, _)
                if x.code == rusqlite::ErrorCode::ConstraintViolation =>
            {
                CONFLICT
            }
            _ => {
                eprintln!("Database operation failed: {e}");
                INTERNAL
            }
        }
    }
}
impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        use std::io::ErrorKind::*;
        match e.kind() {
            NotFound => MISSING,
            AlreadyExists => CONFLICT,
            PermissionDenied => DENIED,
            StorageFull => Error(StatusCode::INSUFFICIENT_STORAGE, "Storage full"),
            _ => Error(StatusCode::BAD_REQUEST, "Cannot access this path"),
        }
    }
}
impl From<rustix::io::Errno> for Error {
    fn from(e: rustix::io::Errno) -> Self {
        if matches!(e, rustix::io::Errno::LOOP | rustix::io::Errno::XDEV) {
            return DENIED;
        }
        Self::from(std::io::Error::from(e))
    }
}
impl From<serde_json::Error> for Error {
    fn from(_: serde_json::Error) -> Self {
        BAD
    }
}
fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64
}
fn token() -> String {
    use rand::Rng;
    rand::rng()
        .sample_iter(rand::distr::Alphanumeric)
        .take(48)
        .map(char::from)
        .collect()
}
fn hash(s: &str) -> String {
    use sha2::{Digest, Sha256};
    format!("{:x}", Sha256::digest(s.as_bytes()))
}
fn cookie(h: &HeaderMap, name: &str) -> String {
    h.get(header::COOKIE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .split(';')
        .filter_map(|s| s.trim().split_once('='))
        .find(|p| p.0 == name)
        .map(|p| hash(p.1))
        .unwrap_or_default()
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Config {
    origin: String,
    listen: String,
    database: PathBuf,
    locations: Vec<storage::Location>,
}
type App = Arc<Server>;
struct Server {
    db: Mutex<Connection>,
    origin: String,
    host: String,
    web: Webauthn,
    flows: Mutex<auth::Flows>,
    roots: HashMap<String, storage::Root>,
    uploads: settings::Uploads,
    writes: Arc<tokio::sync::Mutex<()>>,
    thumbs: Arc<tokio::sync::Semaphore>,
    cache: thumbnails::Cache,
    listings: Arc<tokio::sync::Semaphore>,
    archives: archives::Archives,
}
impl Server {
    fn db(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.db.lock().unwrap()
    }
}
const ASSETS: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/../web/dist");
async fn assets(req: Request) -> Response {
    let path = req.uri().path().trim_start_matches('/');
    let name = match path {
        "" | "setup" | "recent" | "starred" | "trash" | "transfers" => "index.html",
        p if p.starts_with("browse/") => "index.html",
        v => v,
    };
    if path.starts_with("api/") {
        return MISSING.into_response();
    }
    if req.method() != "GET" && req.method() != "HEAD" {
        return BAD.into_response();
    }
    if let Some(file) = ASSETS.get_file(name) {
        let ty = mime_guess::from_path(name)
            .first_or_octet_stream()
            .to_string();
        ([(header::CONTENT_TYPE, ty)], Body::from(file.contents())).into_response()
    } else {
        MISSING.into_response()
    }
}
async fn boundary(State(app): State<App>, req: Request, next: Next) -> Response {
    let headers = req.headers();
    let authority = req
        .uri()
        .authority()
        .map(|a| a.as_str())
        .or_else(|| headers.get("host")?.to_str().ok());
    if authority != Some(&app.host) {
        return DENIED.into_response();
    }
    let mutation = !matches!(req.method().as_str(), "GET" | "HEAD");
    if headers
        .get("origin")
        .is_some_and(|o| o != app.origin.as_str())
        || (mutation && (headers.get("origin").is_none() || headers.get("x-pantry").is_none()))
    {
        return DENIED.into_response();
    }
    let api = req.uri().path().starts_with("/api/");
    if api
        && headers
            .get("sec-fetch-site")
            .is_some_and(|v| v != "same-origin" && v != "none")
    {
        return DENIED.into_response();
    }
    let mut response = next.run(req).await;
    let h = response.headers_mut();
    for (k, v) in [
        ("cache-control", "private, no-store"),
        ("x-content-type-options", "nosniff"),
        ("x-frame-options", "DENY"),
        ("referrer-policy", "no-referrer"),
        ("cross-origin-resource-policy", "same-origin"),
        (
            "permissions-policy",
            "camera=(), microphone=(), geolocation=(), publickey-credentials-get=(self), publickey-credentials-create=(self)",
        ),
        (
            "content-security-policy",
            if api {
                "default-src 'none'; sandbox; frame-ancestors 'none'"
            } else {
                "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; script-src 'self'; worker-src 'self'; font-src 'self' data:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; form-action 'self'"
            },
        ),
    ] {
        h.insert(k, v.parse().unwrap());
    }
    response
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let path = std::env::var("PANTRY_CONFIG").unwrap_or_else(|_| "pantry.toml".into());
    let config: Config = toml::from_str(&std::fs::read_to_string(path)?)?;
    let origin = Url::parse(&config.origin)?;
    let host = origin
        .host_str()
        .ok_or_else(|| anyhow::anyhow!("Missing host"))?;
    anyhow::ensure!(
        origin.origin().ascii_serialization() == config.origin
            && (origin.scheme() == "https"
                || (host == "localhost"
                    && config
                        .listen
                        .parse::<std::net::SocketAddr>()?
                        .ip()
                        .is_loopback())),
        "Use an exact HTTPS origin or loopback localhost"
    );
    let web = WebauthnBuilder::new(host, &origin)?
        .rp_name("Pantry")
        .build()?;
    let args: Vec<_> = std::env::args().skip(1).collect();
    if !args.is_empty() {
        anyhow::ensure!(
            config.database.is_file(),
            "Pantry has not initialized its database"
        );
    }
    let mut db = Connection::open(&config.database)?;
    db.busy_timeout(std::time::Duration::from_secs(5))?;
    db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;")?;

    if let [command, user] = &args[..]
        && command == "recover"
    {
        return auth::recover(&mut db, &web, &config.origin, user);
    }
    if let [command, user, location] = &args[..]
        && command == "grant-admin-location"
    {
        let roots = storage::roots(&config)?;
        let root = roots
            .get(location)
            .ok_or_else(|| anyhow::anyhow!("Unknown location"))?;
        return auth::grant_admin_location(&mut db, &config.origin, user, location, root.access());
    }
    if !args.is_empty() {
        return auth::command(&mut db, &args);
    }
    let roots = storage::roots(&config)?;
    auth::init(&mut db, &config.origin)?;
    let app = Arc::new(Server {
        uploads: settings::Uploads::load(&db)?,
        db: Mutex::new(db),
        origin: config.origin.clone(),
        host: config.origin.split_once("://").unwrap().1.into(),
        web,
        flows: Mutex::default(),
        roots,
        writes: Arc::default(),
        listings: Arc::new(tokio::sync::Semaphore::new(2)),
        archives: archives::Archives::new(),
        cache: thumbnails::Cache::open(config.database.with_file_name("previews-v1.sqlite"))?,
        thumbs: Arc::new(tokio::sync::Semaphore::new(2)),
    });
    let private = auth::private()
        .merge(archives::routes())
        .merge(settings::routes())
        .merge(storage::routes())
        .merge(transfers::routes())
        .route_layer(middleware::from_fn_with_state(app.clone(), auth::guard));
    let router = Router::new()
        .nest("/api/v1", auth::public().merge(private))
        .fallback(assets)
        .layer(middleware::from_fn_with_state(app.clone(), boundary))
        .route("/health", get(|| async { "ready" }))
        .with_state(app.clone());
    let listener = tokio::net::TcpListener::bind(&config.listen).await?;
    tokio::spawn(thumbnails::Cache::maintain(app.clone()));
    tokio::spawn(transfers::worker(app));
    println!("Pantry ready at {}", config.origin);
    axum::serve(
        listener,
        router.into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown())
    .await?;
    Ok(())
}

async fn shutdown() {
    use tokio::signal::unix::{SignalKind, signal};
    let mut term = signal(SignalKind::terminate()).expect("listen for SIGTERM");
    tokio::select! {
        _ = term.recv() => {},
        _ = tokio::signal::ctrl_c() => {},
    }
}
