use super::*;
use axum::{Extension, extract::ConnectInfo, routing::post};
use rand::Rng;
use std::net::SocketAddr;

// Only these endpoints can run before a session exists.
pub fn public() -> Router<App> {
    Router::new()
        .route("/auth/status", get(status))
        .route("/auth/start", post(start))
        .route("/auth/finish", post(finish))
}
pub fn private() -> Router<App> {
    Router::new()
        .route("/me", get(me))
        .route("/logout", post(logout))
        .route("/account", post(change))
        .route("/admin", get(users).post(admin))
}
// A NULL setup hash is the durable marker that initial enrollment is closed.
fn issue(db: &Connection) -> anyhow::Result<String> {
    let key = token();
    anyhow::ensure!(db.execute("UPDATE instance SET setup=?1,expires=?2 WHERE setup IS NOT NULL AND NOT EXISTS(SELECT 1 FROM users)",params![hash(&key),now()+900])?==1,"Setup already closed");
    Ok(key)
}
pub fn init(db: &mut Connection, origin: &str) -> anyhow::Result<()> {
    db.execute_batch(include_str!("schema.sql"))?;
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let initial = tx.execute("INSERT OR IGNORE INTO instance VALUES(1,?1,'',0)", [origin])? == 1;
    let old: String = tx.query_row("SELECT origin FROM instance", [], |r| r.get(0))?;
    anyhow::ensure!(old == origin, "Origin differs from initialized instance");
    let key = if initial { Some(issue(&tx)?) } else { None };
    tx.execute(
        "DELETE FROM sessions WHERE touched<=?1 OR created<=?2",
        params![now() - 86400, now() - 604800],
    )?;
    tx.execute("DELETE FROM pending WHERE expires<=?1", [now()])?;
    tx.commit()?;
    if let Some(key) = key {
        println!("Initial setup at {origin}/setup\nEnrollment key (15 minutes): {key}")
    }
    Ok(())
}
// An existing sole administrator cannot grant themselves a newly mounted
// location through the web UI. Keep this operation on the server console.
pub fn grant_admin_location(
    db: &mut Connection,
    origin: &str,
    user: &str,
    location: &str,
    access: &str,
) -> anyhow::Result<()> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let (id, grants): (String, String) = tx.query_row(
        "SELECT id,grants FROM users WHERE name=?1 AND admin=1 AND disabled=0
         AND EXISTS(SELECT 1 FROM instance WHERE origin=?2)",
        params![user, origin],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let mut grants: HashMap<String, String> = serde_json::from_str(&grants)?;
    anyhow::ensure!(!grants.contains_key(location), "Location already granted");
    grants.insert(location.into(), access.into());
    tx.execute(
        "UPDATE users SET grants=?1,epoch=epoch+1 WHERE id=?2",
        params![serde_json::to_string(&grants)?, id],
    )?;
    tx.execute("DELETE FROM sessions WHERE owner=?1", [&id])?;
    tx.execute("DELETE FROM pending WHERE owner=?1", [&id])?;
    tx.commit()?;
    println!("Granted {access} access to {location} for {user}. Sign in again.");
    Ok(())
}
pub fn command(db: &mut Connection, args: &[String]) -> anyhow::Result<()> {
    match args[0].as_str() {
        "reissue" => println!("Enrollment key (15 minutes): {}", issue(db)?),
        "backup" if args.len() == 2 => {
            let path = std::path::Path::new(&args[1]);
            anyhow::ensure!(!path.exists(), "Backup destination exists");
            db.backup("main", path, None)?;
            let backup = Connection::open(path)?;
            backup.execute_batch("DELETE FROM sessions;DELETE FROM pending;UPDATE instance SET setup='' WHERE setup IS NOT NULL;VACUUM;")?;
            let ok: String = backup.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
            anyhow::ensure!(ok == "ok", "Backup failed integrity check")
        }
        "recover" if args.len() == 3 => {
            let tx = db.transaction()?;
            let uid: String = tx.query_row(
                "WITH active AS (
                   SELECT id,name FROM users WHERE admin=1 AND disabled=0
                   AND EXISTS(SELECT 1 FROM keys WHERE owner=users.id)
                 ) SELECT id FROM active WHERE name=?1 AND (SELECT count(*) FROM active)=1",
                [&args[1]],
                |r| r.get(0),
            )?;
            let (label, data): (String, String) = tx.query_row(
                "SELECT label,credential FROM pending WHERE owner=?1 AND code=?2 AND expires>?3",
                params![uid, args[2], now()],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            tx.execute("DELETE FROM sessions WHERE owner=?1", [&uid])?;
            tx.execute("DELETE FROM keys WHERE owner=?1", [&uid])?;
            tx.execute("DELETE FROM pending WHERE owner=?1", [&uid])?;
            tx.execute("UPDATE users SET epoch=epoch+1 WHERE id=?1", [&uid])?;
            save_key(&tx, &uid, &label, &serde_json::from_str(&data)?)
                .map_err(|_| anyhow::anyhow!("Cannot register key"))?;
            tx.commit()?;
            println!("Recovery completed. Sign in with the new passkey.")
        }
        _ => anyhow::bail!(
            "Usage: pantry [reissue | recover USER CODE | backup DESTINATION | grant-admin-location USER LOCATION]"
        ),
    }
    Ok(())
}

#[derive(Clone, Debug)]
pub struct User {
    pub id: String,
    pub name: String,
    pub admin: bool,
    pub grants: HashMap<String, String>,
    pub epoch: i64,
    pub sid: String,
}
impl User {
    pub fn current(&self, db: &Connection) -> Result<()> {
        if !db.query_row(
            "SELECT EXISTS(SELECT 1 FROM users WHERE id=?1 AND epoch=?2 AND disabled=0)",
            params![self.id, self.epoch],
            |r| r.get::<_, bool>(0),
        )? {
            return Err(DENIED);
        }
        Ok(())
    }
    pub fn fresh(&self, db: &Connection) -> Result<()> {
        self.current(db)?;
        if db.execute(
            "UPDATE sessions SET fresh=0 WHERE id=?1 AND fresh>?2 AND owner=?3",
            params![self.sid, now() - 120, self.id],
        )? != 1
        {
            return Err(Error(
                StatusCode::PRECONDITION_REQUIRED,
                "Verify your passkey again",
            ));
        }
        Ok(())
    }
}
fn session(db: &Connection, h: &HeaderMap) -> Result<User> {
    let digest = cookie(h, "__Host-pantry");
    if digest.is_empty() {
        return Err(AUTH);
    }
    let (mut user, grants) = db
        .query_row(
            "SELECT u.id,u.name,u.admin,u.grants,u.epoch,s.id
         FROM users u JOIN sessions s ON s.owner=u.id
         WHERE s.digest=?1 AND s.touched>?2 AND s.created>?3 AND u.disabled=0",
            params![digest, now() - 86400, now() - 604800],
            |r| {
                let user = User {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    admin: r.get(2)?,
                    grants: HashMap::new(),
                    epoch: r.get(4)?,
                    sid: r.get(5)?,
                };
                Ok((user, r.get::<_, String>(3)?))
            },
        )
        .map_err(|_| AUTH)?;
    user.grants = serde_json::from_str(&grants)?;
    db.execute(
        "UPDATE sessions SET touched=?1 WHERE id=?2 AND touched<?3",
        params![now(), user.sid, now() - 30],
    )?;
    Ok(user)
}
pub async fn guard(State(app): State<App>, mut req: Request, next: Next) -> Result<Response> {
    let user = session(&app.db(), req.headers())?;
    req.extensions_mut().insert(user);
    Ok(next.run(req).await)
}
enum Ceremony {
    Register(PasskeyRegistration, String, String),
    Login(PasskeyAuthentication),
}
struct Flow {
    kind: String,
    name: String,
    id: String,
    epoch: i64,
    sid: String,
    expires: i64,
    ceremony: Ceremony,
}
#[derive(Default)]
pub struct Flows {
    entries: HashMap<String, Flow>,
    rates: HashMap<std::net::IpAddr, (i64, usize)>,
}
async fn status(State(app): State<App>) -> Api {
    let db = app.db();
    let open: bool = db.query_row("SELECT setup IS NOT NULL FROM instance", [], |r| r.get(0))?;
    Ok(Json(json!({"setup":open})))
}
fn username(s: &str) -> Result<String> {
    let s = s.trim().to_ascii_lowercase();
    if !(1..=64).contains(&s.len())
        || !s
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
    {
        return Err(BAD);
    }
    Ok(s)
}
fn keys(db: &Connection, id: &str) -> Result<Vec<Passkey>> {
    let mut stmt = db.prepare("SELECT credential FROM keys WHERE owner=?1")?;
    stmt.query_map([id], |r| r.get::<_, String>(0))?
        .map(|s| Ok(serde_json::from_str(&s?)?))
        .collect()
}
fn keyid(key: &Passkey) -> String {
    let bytes: &[u8] = key.cred_id().as_ref();
    use sha2::{Digest, Sha256};
    format!("{:x}", Sha256::digest(bytes))
}
fn save_key(db: &Connection, uid: &str, label: &str, key: &Passkey) -> Result<()> {
    db.execute(
        "INSERT INTO keys VALUES(?1,?2,?3,?4,?5)",
        params![keyid(key), uid, label, serde_json::to_string(key)?, now()],
    )?;
    Ok(())
}
#[derive(Deserialize)]
struct Begin {
    kind: String,
    name: String,
    #[serde(default)]
    key: String,
    #[serde(default)]
    label: String,
}
fn with_cookie(value: Value, name: &str, secret: &str, ttl: u64) -> Response {
    (
        [(
            header::SET_COOKIE,
            format!(
                "__Host-{name}={secret}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age={ttl}"
            ),
        )],
        Json(value),
    )
        .into_response()
}
async fn start(
    State(app): State<App>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    h: HeaderMap,
    Json(input): Json<Begin>,
) -> Result<Response> {
    let mut flows = app.flows.lock().unwrap();
    let t = now();
    flows.entries.retain(|_, v| v.expires > t);
    flows.rates.retain(|_, (end, _)| *end > t);
    let hits = flows.rates.entry(addr.ip()).or_insert((t + 60, 0));
    hits.1 += 1;
    if hits.1 > 60 || flows.entries.len() >= 512 {
        return Err(Error(StatusCode::TOO_MANY_REQUESTS, "Try again later"));
    }
    let name = username(&input.name)?;
    let kind = input.kind;
    let db = app.db();
    let mut sid = String::new();
    let mut setup = String::new();
    let (id, epoch) = if kind == "setup" {
        setup = hash(&input.key);
        if !db
            .query_row(
                "SELECT setup=?1 AND expires>?2 FROM instance",
                params![setup, t],
                |r| r.get::<_, bool>(0),
            )
            .unwrap_or(false)
        {
            return Err(DENIED);
        }
        (Uuid::from_bytes(rand::random()).to_string(), 0)
    } else {
        db.query_row(
            "SELECT id,epoch FROM users WHERE name=?1 AND disabled=0",
            [&name],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)),
        )
        .map_err(|_| AUTH)?
    };
    if matches!(kind.as_str(), "add" | "verify") {
        let u = session(&db, &h)?;
        if u.id != id {
            return Err(DENIED);
        }
        if kind == "add" {
            u.fresh(&db)?
        }
        sid = u.sid;
    }
    let known = keys(&db, &id)?;
    let (options, ceremony) = match kind.as_str() {
        "setup" | "add" | "enroll" | "recover" => {
            if kind == "enroll" && !known.is_empty() {
                return Err(DENIED);
            }
            if kind == "recover"
                && !db.query_row("SELECT admin FROM users WHERE id=?1", [&id], |r| {
                    r.get::<_, bool>(0)
                })?
            {
                return Err(DENIED);
            }
            let label = input.label.trim().to_string();
            if label.is_empty() || label.len() > 72 {
                return Err(BAD);
            }
            let (options, state) = app
                .web
                .start_passkey_registration(
                    Uuid::parse_str(&id).map_err(|_| BAD)?,
                    &name,
                    &name,
                    Some(known.iter().map(|k| k.cred_id().clone()).collect()),
                )
                .map_err(|_| BAD)?;
            (
                serde_json::to_value(options)?,
                Ceremony::Register(state, label, setup),
            )
        }
        "verify" | "login" if !known.is_empty() => {
            let (options, state) = app
                .web
                .start_passkey_authentication(&known)
                .map_err(|_| AUTH)?;
            (serde_json::to_value(options)?, Ceremony::Login(state))
        }
        _ => return Err(AUTH),
    };
    let secret = token();
    flows.entries.insert(
        hash(&secret),
        Flow {
            kind,
            name,
            id,
            epoch,
            sid,
            expires: t + 120,
            ceremony,
        },
    );
    Ok(with_cookie(options, "flow", &secret, 120))
}

// Taking the flow before verification makes even failed challenges single-use.
async fn finish(
    State(app): State<App>,
    h: HeaderMap,
    Json(input): Json<Value>,
) -> Result<Response> {
    let f = app
        .flows
        .lock()
        .unwrap()
        .entries
        .remove(&cookie(&h, "__Host-flow"))
        .filter(|f| f.expires > now())
        .ok_or(AUTH)?;
    let mut db = app.db();
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    if f.kind != "setup"
        && !tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM users WHERE id=?1 AND disabled=0 AND epoch=?2)",
            params![f.id, f.epoch],
            |r| r.get::<_, bool>(0),
        )?
    {
        return Err(AUTH);
    }
    if !f.sid.is_empty() && session(&tx, &h)?.sid != f.sid {
        return Err(AUTH);
    }
    let mut response = Json(json!({"ok":true})).into_response();
    match f.ceremony {
        Ceremony::Register(state, label, setup) => {
            let key = app
                .web
                .finish_passkey_registration(&serde_json::from_value(input)?, &state)
                .map_err(|_| AUTH)?;
            if f.kind == "setup" {
                if tx.execute("UPDATE instance SET setup=NULL,expires=0 WHERE setup=?1 AND expires>?2 AND NOT EXISTS(SELECT 1 FROM users)",params![setup,now()])?!=1{return Err(DENIED)}
                let grants: HashMap<_, _> =
                    app.roots.iter().map(|(id, r)| (id, r.access())).collect();
                tx.execute(
                    "INSERT INTO users(id,name,admin,grants) VALUES(?1,?2,1,?3)",
                    params![f.id, f.name, serde_json::to_string(&grants)?],
                )?;
                save_key(&tx, &f.id, &label, &key)?;
            } else if f.kind == "add" {
                save_key(&tx, &f.id, &label, &key)?
            } else {
                if f.kind == "enroll" && !keys(&tx, &f.id)?.is_empty() {
                    return Err(DENIED);
                }
                let code = format!("{:010}", rand::rng().random_range(0..10_000_000_000u64));
                tx.execute("DELETE FROM pending WHERE expires<=?1", [now()])?;
                tx.execute(
                    "INSERT INTO pending VALUES(?1,?2,?3,?4,?5)",
                    params![code, f.id, label, serde_json::to_string(&key)?, now() + 300],
                )?;
                response = Json(json!({"code":code})).into_response();
            }
        }
        Ceremony::Login(state) => {
            let assertion: PublicKeyCredential = serde_json::from_value(input)?;
            if let Some(handle) = assertion.get_user_unique_id()
                && handle != Uuid::parse_str(&f.id).map_err(|_| AUTH)?.as_bytes()
            {
                return Err(AUTH);
            }
            let checked = app
                .web
                .finish_passkey_authentication(&assertion, &state)
                .map_err(|_| AUTH)?;
            if !checked.user_verified() {
                return Err(AUTH);
            }
            let mut key = keys(&tx, &f.id)?
                .into_iter()
                .find(|k| k.cred_id() == checked.cred_id())
                .ok_or(AUTH)?;
            key.update_credential(&checked);
            tx.execute(
                "UPDATE keys SET credential=?1 WHERE id=?2",
                params![serde_json::to_string(&key)?, keyid(&key)],
            )?;
            if f.kind == "verify" {
                tx.execute(
                    "UPDATE sessions SET fresh=?1 WHERE id=?2",
                    params![now(), f.sid],
                )?;
            } else {
                let secret = token();
                let device = h
                    .get("user-agent")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("Browser")
                    .chars()
                    .take(180)
                    .collect::<String>();
                tx.execute(
                    "DELETE FROM sessions WHERE digest=?1 OR touched<=?2 OR created<=?3",
                    params![cookie(&h, "__Host-pantry"), now() - 86400, now() - 604800],
                )?;
                tx.execute("INSERT INTO sessions(id,digest,owner,created,touched,device) VALUES(?1,?2,?3,?4,?4,?5)",params![token(),hash(&secret),f.id,now(),device])?;
                response = with_cookie(json!({"ok":true}), "pantry", &secret, 604800);
            }
        }
    }
    tx.commit()?;
    eprintln!("security event={} user={}", f.kind, f.id);
    Ok(response)
}
fn rows(db: &Connection, sql: &str, uid: &str) -> Result<Vec<Value>> {
    let mut stmt = db.prepare(sql)?;
    stmt.query_map([uid], |r| r.get::<_, String>(0))?
        .map(|s| Ok(serde_json::from_str(&s?)?))
        .collect()
}
async fn me(State(app): State<App>, Extension(u): Extension<User>) -> Api {
    let db = app.db();
    u.current(&db)?;
    let home: Option<String> = db
        .query_row(
            "SELECT location FROM home_locations WHERE owner=?1",
            [&u.id],
            |r| r.get(0),
        )
        .optional()?;
    let credentials = rows(
        &db,
        "SELECT json_object('id',id,'label',label,'created',created) FROM keys WHERE owner=?1",
        &u.id,
    )?;
    let sessions = rows(
        &db,
        "SELECT json_object('id',id,'device',device,'touched',touched) FROM sessions WHERE owner=?1 AND touched>unixepoch()-86400 AND created>unixepoch()-604800",
        &u.id,
    )?;
    Ok(Json(
        json!({"id":u.id,"name":u.name,"admin":u.admin,"credentials":credentials,"sessions":sessions,"sid":u.sid,"locations":storage::locations(&app,&u,home.as_deref())}),
    ))
}
async fn logout(State(app): State<App>, Extension(u): Extension<User>) -> Result<Response> {
    app.db()
        .execute("DELETE FROM sessions WHERE id=?1", [u.sid])?;
    Ok(with_cookie(json!({"ok":true}), "pantry", "", 0))
}
#[derive(Deserialize)]
struct Change {
    action: String,
    #[serde(default)]
    id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    grants: HashMap<String, String>,
    #[serde(default)]
    admin: bool,
}
async fn change(
    State(app): State<App>,
    Extension(u): Extension<User>,
    Json(q): Json<Change>,
) -> Api {
    let db = app.db();
    match q.action.as_str() {
        "home" => {
            u.current(&db)?;
            if !u.grants.contains_key(&q.id) || !app.roots.contains_key(&q.id) {
                return Err(DENIED);
            }
            db.execute(
                "INSERT INTO home_locations VALUES(?1,?2) ON CONFLICT(owner) DO UPDATE SET location=excluded.location",
                params![u.id, q.id],
            )?;
        }
        "revoke" => {
            db.execute(
                "DELETE FROM sessions WHERE id=?1 AND owner=?2",
                params![q.id, u.id],
            )?;
        }
        "all" => {
            db.execute("DELETE FROM sessions WHERE owner=?1", [&u.id])?;
        }
        "remove" | "rename" => {
            u.fresh(&db)?;
            if q.action == "rename" {
                if q.name.trim().is_empty() || q.name.len() > 72 {
                    return Err(BAD);
                }
                db.execute(
                    "UPDATE keys SET label=?1 WHERE id=?2 AND owner=?3",
                    params![q.name, q.id, u.id],
                )?;
            } else {
                if db.execute("DELETE FROM keys WHERE owner=?1 AND id=?2 AND (SELECT count(*) FROM keys WHERE owner=?1)>1",params![u.id,q.id])?!=1{return Err(CONFLICT)}
                db.execute(
                    "DELETE FROM sessions WHERE owner=?1 AND id<>?2",
                    params![u.id, u.sid],
                )?;
            }
        }
        _ => return Err(BAD),
    }
    eprintln!("security event={} user={}", q.action, u.id);
    Ok(Json(json!({"ok":true})))
}
async fn users(State(app): State<App>, Extension(u): Extension<User>) -> Api {
    if !u.admin {
        return Err(DENIED);
    }
    let db = app.db();
    u.current(&db)?;
    let users = rows(
        &db,
        "SELECT json_object('id',id,'name',name,'admin',admin,'disabled',disabled,'grants',json(grants),'keys',(SELECT count(*) FROM keys WHERE owner=users.id)) FROM users WHERE ?1<>'' ORDER BY name",
        &u.id,
    )?;
    let pending = rows(
        &db,
        "SELECT json_object('id',owner,'label',label,'code',code) FROM pending WHERE expires>unixepoch() AND owner<>?1 AND NOT EXISTS(SELECT 1 FROM keys WHERE keys.owner=pending.owner)",
        &u.id,
    )?;
    let roots: Vec<_> = app
        .roots
        .iter()
        .map(|(id, r)| json!({"id":id,"name":r.name,"access":r.access()}))
        .collect();
    Ok(Json(json!({"users":users,"pending":pending,"roots":roots})))
}
async fn admin(
    State(app): State<App>,
    Extension(u): Extension<User>,
    Json(q): Json<Change>,
) -> Api {
    if !u.admin {
        return Err(DENIED);
    }
    let _write = app.writes.lock().await;
    let mut db = app.db();
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    u.fresh(&tx)?;
    let id = q.id;
    if id == u.id {
        return Err(DENIED);
    }
    match q.action.as_str() {
        "create" => {
            tx.execute(
                "INSERT INTO users(id,name,admin,grants) VALUES(?1,?2,?3,'{}')",
                params![
                    Uuid::from_bytes(rand::random()).to_string(),
                    username(&q.name)?,
                    q.admin
                ],
            )?;
        }
        "approve" => {
            let (uid, label, data): (String, String, String) = tx.query_row(
                "SELECT owner,label,credential FROM pending JOIN users ON owner=users.id
                 WHERE code=?1 AND expires>?2 AND disabled=0",
                params![id, now()],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?;
            if uid == u.id || !keys(&tx, &uid)?.is_empty() {
                return Err(DENIED);
            }
            save_key(&tx, &uid, &label, &serde_json::from_str(&data)?)?;
            tx.execute("DELETE FROM pending WHERE owner=?1", [uid])?;
        }
        "grant" | "disable" | "enable" | "reset" => {
            if q.action == "grant" {
                for (location, access) in &q.grants {
                    let root = app.roots.get(location).ok_or(BAD)?;
                    if access != "read" && (access != "write" || root.access() != "write") {
                        return Err(DENIED);
                    }
                }
                tx.execute(
                    "UPDATE users SET grants=?1 WHERE id=?2",
                    params![serde_json::to_string(&q.grants)?, id],
                )?;
                tx.execute(
                    "DELETE FROM home_locations WHERE owner=?1 AND location NOT IN
                    (SELECT key FROM json_each((SELECT grants FROM users WHERE id=?1)))",
                    [&id],
                )?;
            } else if q.action == "reset" {
                tx.execute("DELETE FROM keys WHERE owner=?1", [&id])?;
            } else {
                tx.execute(
                    "UPDATE users SET disabled=?1 WHERE id=?2",
                    params![q.action == "disable", id],
                )?;
            }
            tx.execute("DELETE FROM sessions WHERE owner=?1", [&id])?;
            tx.execute("DELETE FROM pending WHERE owner=?1", [&id])?;
            tx.execute("UPDATE users SET epoch=epoch+1 WHERE id=?1", [&id])?;
        }
        _ => return Err(BAD),
    }
    tx.commit()?;
    eprintln!("security admin={} action={}", u.id, q.action);
    Ok(Json(json!({"ok":true})))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn db() -> Connection {
        let mut db = Connection::open_in_memory().unwrap();
        init(&mut db, "https://pantry.example").unwrap();
        db
    }
    #[test]
    fn initial_setup_survives_restart_and_never_automatically_reopens() {
        let mut db = db();
        let first = issue(&db).unwrap();
        let stored: String = db
            .query_row("SELECT setup FROM instance", [], |r| r.get(0))
            .unwrap();
        assert_eq!(stored, hash(&first));
        init(&mut db, "https://pantry.example").unwrap();
        assert!(init(&mut db, "https://other.example").is_err());
        assert_eq!(
            db.query_row("SELECT setup FROM instance", [], |r| r.get::<_, String>(0))
                .unwrap(),
            stored
        );
        db.execute("UPDATE instance SET setup=NULL", []).unwrap();
        init(&mut db, "https://pantry.example").unwrap();
        assert!(issue(&db).is_err());
    }
    #[test]
    fn sessions_expire_and_elevation_is_single_use() {
        let db = db();
        db.execute(
            "INSERT INTO users(id,name,admin,grants) VALUES('u','reader',0,'{}')",
            [],
        )
        .unwrap();
        let mut h = HeaderMap::new();
        h.insert("cookie", "__Host-pantry=test".parse().unwrap());
        for (age, idle, active) in [(0, 0, true), (604801, 0, false), (86401, 86401, false)] {
            db.execute(
                "INSERT OR REPLACE INTO sessions VALUES('s',?1,'u',?2,?3,?4,'browser')",
                params![hash("test"), now() - age, now() - idle, now()],
            )
            .unwrap();
            let user = session(&db, &h);
            assert_eq!(user.is_ok(), active);
            if let Ok(u) = user {
                u.fresh(&db).unwrap();
                assert!(u.fresh(&db).is_err());
            }
        }
    }
    #[test]
    fn new_mount_needs_an_explicit_grant_and_new_sign_in() {
        let mut db = db();
        db.execute_batch(
            "INSERT INTO users(id,name,admin,grants) VALUES('u','alex',1,'{\"media\":\"read\"}'),('r','reader',0,'{}');
             INSERT INTO sessions VALUES('s','digest','u',1,1,1,'browser');",
        ).unwrap();
        let origin = "https://pantry.example";
        assert!(grant_admin_location(&mut db, origin, "reader", "files", "write").is_err());
        assert!(grant_admin_location(&mut db, origin, "alex", "media", "write").is_err());
        grant_admin_location(&mut db, origin, "alex", "files", "write").unwrap();
        let grants: String = db
            .query_row("SELECT grants FROM users WHERE id='u'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&grants).unwrap(),
            json!({"files":"write","media":"read"})
        );
        assert_eq!(
            db.query_row("SELECT count(*) FROM sessions", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            0
        );
    }
    #[test]
    fn backup_does_not_restore_enrollment_or_sessions() {
        let mut db = db();
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("backup.db");
        command(&mut db, &["backup".into(), dest.to_str().unwrap().into()]).unwrap();
        let backup = Connection::open(dest).unwrap();
        assert_eq!(
            backup
                .query_row("SELECT setup FROM instance", [], |r| r.get::<_, String>(0))
                .unwrap(),
            ""
        );
    }
}
