use super::*;
use axum::{Extension, extract::ConnectInfo, routing::post};
use base64ct::{Base64UrlUnpadded, Encoding};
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
}
// An empty hash waits for reissue. NULL permanently closes enrollment.
fn issue(db: &Connection) -> anyhow::Result<String> {
    let key = token();
    anyhow::ensure!(db.execute("UPDATE instance SET setup=?1,expires=?2 WHERE setup IS NOT NULL AND NOT EXISTS(SELECT 1 FROM users)",params![hash(&key),now()+900])?==1,"Setup already closed");
    Ok(key)
}
pub fn init(db: &mut Connection, origin: &str) -> anyhow::Result<()> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let version: i64 = tx.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    anyhow::ensure!(version <= 2, "Database requires a newer version of Pantry");
    tx.execute_batch(include_str!("schema.sql"))?;
    settings::init(&tx)?;
    tx.execute("INSERT OR IGNORE INTO instance VALUES(1,?1,'',0)", [origin])?;
    let (old, setup_open): (String, bool) =
        tx.query_row("SELECT origin, setup IS NOT NULL FROM instance", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?;
    anyhow::ensure!(old == origin, "Origin differs from initialized instance");
    if version < 2 {
        // Existing sessions do not record how the user signed in.
        tx.execute_batch(
            "DROP TABLE IF EXISTS pending; DELETE FROM sessions; PRAGMA user_version=2;",
        )?;
    }
    tx.execute(
        "DELETE FROM sessions WHERE touched<=?1 OR created<=?2",
        params![now() - 86400, now() - 604800],
    )?;

    tx.commit()?;
    if setup_open {
        println!(
            "Initial setup at {origin}/setup\nRun 'pantry reissue' in a private terminal to get an enrollment key."
        );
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
            backup.execute_batch("DELETE FROM sessions;DROP TABLE IF EXISTS pending;UPDATE instance SET setup='' WHERE setup IS NOT NULL;VACUUM;")?;
            let ok: String = backup.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
            anyhow::ensure!(ok == "ok", "Backup failed integrity check")
        }
        _ => anyhow::bail!(
            "Usage: pantry [reissue | recover USER | backup DESTINATION | grant-admin-location USER LOCATION]"
        ),
    }
    Ok(())
}

#[derive(Clone, Debug)]
pub struct User {
    pub id: String,
    pub name: String,
    pub grants: HashMap<String, String>,
    pub epoch: i64,
    pub sid: String,
}
impl User {
    pub fn is_admin(&self, db: &Connection) -> Result<bool> {
        Ok(db.query_row(
            "SELECT EXISTS(SELECT 1 FROM users WHERE id=?1 AND epoch=?2 AND disabled=0 AND admin=1)",
            params![self.id, self.epoch],
            |r| r.get(0),
        )?)
    }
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
    let t = now();
    let (mut user, grants, touched) = db
        .query_row(
            "SELECT u.id,u.name,u.grants,u.epoch,s.id,s.touched
         FROM users u JOIN sessions s ON s.owner=u.id
         WHERE s.digest=?1 AND s.touched>?2 AND s.created>?3 AND u.disabled=0",
            params![digest, t - 86400, t - 604800],
            |r| {
                let user = User {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    grants: HashMap::new(),
                    epoch: r.get(3)?,
                    sid: r.get(4)?,
                };
                Ok((user, r.get::<_, String>(2)?, r.get::<_, i64>(5)?))
            },
        )
        .map_err(|_| AUTH)?;
    user.grants = serde_json::from_str(&grants)?;
    if touched < t - 30 {
        // Only refresh the activity timestamp we actually checked.
        db.execute(
            "UPDATE sessions SET touched=?1 WHERE id=?2 AND touched=?3",
            params![t, user.sid, touched],
        )?;
    }
    Ok(user)
}
pub async fn guard(State(app): State<App>, mut req: Request, next: Next) -> Result<Response> {
    let user = session(&app.db(), req.headers())?;
    req.extensions_mut().insert(user);
    Ok(next.run(req).await)
}
enum Ceremony {
    Setup {
        registration: PasskeyRegistration,
        proof: String,
        id: String,
        name: String,
        label: String,
    },
    Add {
        registration: PasskeyRegistration,
        user: User,
        label: String,
    },
    Authenticate {
        state: DiscoverableAuthentication,
        verify: Option<User>,
    },
}
struct Flow {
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
fn key_label(label: &str) -> Result<String> {
    let label = label.trim();
    if label.is_empty() || label.len() > 72 {
        return Err(BAD);
    }
    Ok(label.to_owned())
}
fn registration(
    web: &Webauthn,
    id: &str,
    name: &str,
    known: &[Passkey],
) -> Result<(Value, PasskeyRegistration)> {
    let (options, state) = web
        .start_passkey_registration(
            Uuid::parse_str(id).map_err(|_| BAD)?,
            name,
            name,
            Some(known.iter().map(|k| k.cred_id().clone()).collect()),
        )
        .map_err(|_| BAD)?;
    // The general passkey builder permits non-resident credentials by default.
    let mut options = serde_json::to_value(options)?;
    let selection = &mut options["publicKey"]["authenticatorSelection"];
    selection["residentKey"] = json!("required");
    selection["requireResidentKey"] = json!(true);
    Ok((options, state))
}

fn sole_admin(db: &Connection, origin: &str, user: &str) -> anyhow::Result<(String, i64)> {
    Ok(db.query_row(
        "WITH active AS (SELECT id,name,epoch FROM users WHERE admin=1 AND disabled=0
         AND EXISTS(SELECT 1 FROM keys WHERE owner=users.id))
         SELECT id,epoch FROM active WHERE name=?1 AND (SELECT count(*) FROM active)=1
         AND EXISTS(SELECT 1 FROM instance WHERE origin=?2 AND setup IS NULL)",
        params![user, origin],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?)
}

// Only the process attached to the operator's terminal holds the challenge
// state. The browser handles the authenticator, with no recovery HTTP API.
pub fn recover(
    db: &mut Connection,
    web: &Webauthn,
    origin: &str,
    user: &str,
) -> anyhow::Result<()> {
    use std::io::{BufRead, Read, Write};
    let (id, epoch) = sole_admin(db, origin, user)?;
    let (options, state) = registration(web, &id, user, &[])
        .map_err(|_| anyhow::anyhow!("Cannot start registration"))?;
    let payload = Base64UrlUnpadded::encode_string(&serde_json::to_vec(&options["publicKey"])?);
    let started = std::time::Instant::now();
    println!(
        "Open this link on your own device within five minutes:\n{origin}/setup#passkey={payload}"
    );
    println!(
        "Paste the response from that device to replace all passkeys and end all sessions for {user}. Press Ctrl+C to cancel."
    );
    std::io::stdout().flush()?;
    let mut line = String::new();
    std::io::stdin().lock().take(65536).read_line(&mut line)?;
    anyhow::ensure!(
        started.elapsed().as_secs() < 300 && line.len() < 65536,
        "Recovery cancelled or expired"
    );
    let key = web.finish_passkey_registration(&serde_json::from_str(line.trim())?, &state)?;
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    anyhow::ensure!(
        sole_admin(&tx, origin, user)? == (id.clone(), epoch),
        "Account changed"
    );
    tx.execute("DELETE FROM sessions WHERE owner=?1", [&id])?;
    tx.execute("DELETE FROM keys WHERE owner=?1", [&id])?;
    tx.execute("UPDATE users SET epoch=epoch+1 WHERE id=?1", [&id])?;
    save_key(&tx, &id, "Recovered passkey", &key)
        .map_err(|_| anyhow::anyhow!("Cannot register key"))?;
    tx.commit()?;
    println!("Recovery completed. Sign in with the new passkey.");
    Ok(())
}

fn matching_key(db: &Connection, owner: &str, credential: &[u8]) -> Result<Passkey> {
    let stored: String = db
        .query_row(
            "SELECT k.credential FROM keys k JOIN users u ON u.id=k.owner
         WHERE u.id=?1 AND k.id=?2 AND u.disabled=0",
            params![owner, keyid(credential)],
            |r| r.get(0),
        )
        .map_err(|_| AUTH)?;
    serde_json::from_str(&stored).map_err(|_| AUTH)
}
fn keyid(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    format!("{:x}", Sha256::digest(bytes))
}
fn save_key(db: &Connection, uid: &str, label: &str, key: &Passkey) -> Result<()> {
    db.execute(
        "INSERT INTO keys VALUES(?1,?2,?3,?4,?5)",
        params![
            keyid(key.cred_id().as_ref()),
            uid,
            label,
            serde_json::to_string(key)?,
            now()
        ],
    )?;
    Ok(())
}
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
enum Begin {
    Setup {
        name: String,
        key: String,
        label: String,
    },
    Add {
        label: String,
    },
    Login {},
    Verify {},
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
    Json(input): Json<Value>,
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
    let request = serde_json::from_value::<Begin>(input)?;
    let authenticate = |verify| -> Result<_> {
        let (options, state) = app
            .web
            .start_discoverable_authentication()
            .map_err(|_| AUTH)?;
        Ok((
            json!({"publicKey":options.public_key}),
            Ceremony::Authenticate { state, verify },
        ))
    };
    let (options, ceremony) = match request {
        Begin::Login {} => authenticate(None)?,
        Begin::Verify {} => authenticate(Some(session(&app.db(), &h)?))?,
        Begin::Setup { name, key, label } => {
            let name = username(&name)?;
            let proof = hash(&key);
            let valid: bool = app.db().query_row(
                "SELECT setup IS NOT NULL AND setup=?1 AND expires>?2 AND NOT EXISTS(SELECT 1 FROM users) FROM instance",
                params![proof, t], |r|r.get(0))?;
            if !valid {
                return Err(DENIED);
            }
            let id = Uuid::from_bytes(rand::random()).to_string();
            let label = key_label(&label)?;
            let (options, registration) = registration(&app.web, &id, &name, &[])?;
            (
                options,
                Ceremony::Setup {
                    registration,
                    proof,
                    id,
                    name,
                    label,
                },
            )
        }
        Begin::Add { label } => {
            let db = app.db();
            let user = session(&db, &h)?;
            let label = key_label(&label)?;
            user.fresh(&db)?;
            let (options, registration) =
                registration(&app.web, &user.id, &user.name, &keys(&db, &user.id)?)?;
            (
                options,
                Ceremony::Add {
                    registration,
                    user,
                    label,
                },
            )
        }
    };
    let secret = token();
    flows.entries.insert(
        hash(&secret),
        Flow {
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
    let mut response = Json(json!({"ok":true})).into_response();
    let (event, uid) = match f.ceremony {
        Ceremony::Setup {
            registration,
            proof,
            id,
            name,
            label,
        } => {
            let key = app
                .web
                .finish_passkey_registration(&serde_json::from_value(input)?, &registration)
                .map_err(|_| AUTH)?;
            if tx.execute("UPDATE instance SET setup=NULL,expires=0 WHERE setup=?1 AND expires>?2 AND NOT EXISTS(SELECT 1 FROM users)",params![proof,now()])?!=1{return Err(DENIED)}
            let grants: HashMap<_, _> = app.roots.iter().map(|(id, r)| (id, r.access())).collect();
            tx.execute(
                "INSERT INTO users(id,name,admin,grants) VALUES(?1,?2,1,?3)",
                params![id, name, serde_json::to_string(&grants)?],
            )?;
            save_key(&tx, &id, &label, &key)?;
            ("setup", id)
        }
        Ceremony::Add {
            registration,
            user,
            label,
        } => {
            user.current(&tx)?;
            if session(&tx, &h)?.sid != user.sid {
                return Err(AUTH);
            }
            let key = app
                .web
                .finish_passkey_registration(&serde_json::from_value(input)?, &registration)
                .map_err(|_| AUTH)?;
            save_key(&tx, &user.id, &label, &key)?;
            ("add", user.id)
        }
        Ceremony::Authenticate { state, verify } => {
            let assertion: PublicKeyCredential = serde_json::from_value(input)?;
            let (handle, cred_id) = app
                .web
                .identify_discoverable_authentication(&assertion)
                .map_err(|_| AUTH)?;
            let id = handle.to_string();
            if let Some(expected) = &verify {
                // Verification belongs to the account and session that requested it.
                let current = session(&tx, &h)?;
                if id != expected.id
                    || current.id != id
                    || current.sid != expected.sid
                    || current.epoch != expected.epoch
                {
                    return Err(AUTH);
                }
            }
            let mut key = matching_key(&tx, &id, cred_id)?;
            let checked = app
                .web
                .finish_discoverable_authentication_v2(&assertion, state, &key)
                .map_err(|_| AUTH)?;
            if !checked.user_verified() || checked.cred_id() != key.cred_id() {
                return Err(AUTH);
            }
            key.update_credential(&checked);
            tx.execute(
                "UPDATE keys SET credential=?1 WHERE id=?2 AND owner=?3",
                params![
                    serde_json::to_string(&key)?,
                    keyid(key.cred_id().as_ref()),
                    id
                ],
            )?;
            if let Some(user) = verify {
                tx.execute(
                    "UPDATE sessions SET fresh=?1 WHERE id=?2",
                    params![now(), user.sid],
                )?;
                ("verify", id)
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
                tx.execute("INSERT INTO sessions(id,digest,owner,created,touched,device) VALUES(?1,?2,?3,?4,?4,?5)",params![token(),hash(&secret),id,now(),device])?;
                response = with_cookie(json!({"ok":true}), "pantry", &secret, 604800);
                ("login", id)
            }
        }
    };
    tx.commit()?;
    eprintln!("security event={event} user={uid}");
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
    Ok(Json(json!({
        "id":u.id, "name":u.name, "admin":u.is_admin(&db)?,
        "concurrentUploads":app.uploads.limit(),"defaultPermissions":settings::defaults(&db)?,
        "credentials":credentials, "sessions":sessions, "sid":u.sid,
        "locations":storage::locations(&app,&u,home.as_deref())
    })))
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
#[cfg(test)]
mod tests {
    use super::*;
    fn db() -> Connection {
        let mut db = Connection::open_in_memory().unwrap();
        init(&mut db, "https://pantry.example").unwrap();
        db
    }
    #[test]
    fn setup_waits_for_an_explicit_key_request() {
        let mut db = db();
        let waiting = |db: &Connection| {
            db.query_row("SELECT setup='' AND expires=0 FROM instance", [], |r| {
                r.get::<_, bool>(0)
            })
            .unwrap()
        };
        assert!(waiting(&db));
        init(&mut db, "https://pantry.example").unwrap();
        assert!(waiting(&db));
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
    fn upgrade_preserves_accounts_and_recovery_requires_one_active_admin() {
        let mut db = db();
        let origin = "https://pantry.example";
        db.execute_batch(
            "PRAGMA user_version=1;
             UPDATE instance SET setup=NULL;
             CREATE TABLE pending(id TEXT);
             INSERT INTO users(id,name,admin,grants) VALUES('u','alex',1,'{}'),('o','other',1,'{}');
             INSERT INTO keys VALUES('a','u','key','{}',0);",
        )
        .unwrap();
        init(&mut db, origin).unwrap();
        assert!(!db.table_exists(None, "pending").unwrap());
        assert_eq!(sole_admin(&db, origin, "alex").unwrap(), ("u".into(), 0));
        assert!(sole_admin(&db, origin, "other").is_err());
        assert!(issue(&db).is_err());
        db.execute("INSERT INTO keys VALUES('b','o','key','{}',0)", [])
            .unwrap();
        assert!(sole_admin(&db, origin, "alex").is_err());
        db.execute("UPDATE users SET disabled=1 WHERE id='u'", [])
            .unwrap();
        assert!(sole_admin(&db, origin, "alex").is_err());
        assert_eq!(sole_admin(&db, origin, "other").unwrap(), ("o".into(), 0));
    }
    #[test]
    fn upgrade_invalidates_existing_sessions_once() {
        let mut db = db();
        let origin = "https://pantry.example";
        db.execute_batch(
            "PRAGMA user_version=1;
             UPDATE instance SET setup=NULL;
             INSERT INTO users(id,name,admin,grants) VALUES('u','alex',1,'{}');
             INSERT INTO keys VALUES('a','u','key','{}',0);",
        )
        .unwrap();
        let create_session = "INSERT INTO sessions VALUES('s','digest','u',unixepoch(),unixepoch(),unixepoch(),'browser')";
        let sessions = |db: &Connection| {
            db.query_row("SELECT count(*) FROM sessions", [], |r| r.get::<_, i64>(0))
                .unwrap()
        };
        db.execute(create_session, []).unwrap();
        assert!(init(&mut db, "https://other.example").is_err());
        assert_eq!(sessions(&db), 1);
        init(&mut db, origin).unwrap();
        assert_eq!(sessions(&db), 0);
        assert_eq!(sole_admin(&db, origin, "alex").unwrap(), ("u".into(), 0));
        db.execute(create_session, []).unwrap();
        init(&mut db, origin).unwrap();
        assert_eq!(sessions(&db), 1);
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
        issue(&db).unwrap();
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
