import { Pencil, Trash, ChevronDown, Server, Lock } from "pixelarticons/react";
import { useEffect, useState, type ReactNode } from "react";
import {
  api,
  ceremony,
  describe,
  expired,
  homeLocation,
  type Me,
  type LocationInfo,
} from "./api";
import { Choice, Modal, Popup, ThemeButton } from "./controls";
import { Loading } from "./loading";
import { NappingCat } from "./art";

export function Gate({
  children,
}: {
  children: (me: Me, refresh: () => void) => ReactNode;
}) {
  const [user, setUser] = useState<Me>();
  const [mode, setMode] = useState<"setup" | "enroll" | "login" | "recover">(
    "login",
  );
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [label, setLabel] = useState("");
  const [message, setMessage] = useState("");
  const [dark, setDark] = useState(
    document.documentElement.dataset.theme === "dark",
  );
  async function refresh() {
    try {
      setUser(await api<Me>("me"));
    } catch (err) {
      setMessage(describe(err));
    }
  }
  useEffect(() => {
    const clear = () => {
      setUser(undefined);
      setMode("login");
      setMessage("Sign in to continue.");
      setKey("");
      setDark(document.documentElement.dataset.theme === "dark");
    };
    const channel = new BroadcastChannel("pantry-session");
    const logout = () => {
      clear();
      channel.postMessage("end");
    };
    channel.onmessage = clear;
    const check = (e: PageTransitionEvent) => {
      if (e.persisted) {
        clear();
        void refresh();
      }
    };
    addEventListener("pantry-expired", logout);
    addEventListener("pageshow", check);
    api<{ setup: boolean }>("auth/status")
      .then(async (status) => {
        if (status.setup) setMode("setup");
        else if (location.pathname === "/enroll") setMode("enroll");
        else {
          const response = await fetch("/api/v1/me", { cache: "no-store" });
          if (response.ok) setUser(await response.json());
        }
      })
      .catch((e) => setMessage(describe(e)))
      .finally(() => setLoading(false));
    return () => {
      removeEventListener("pantry-expired", logout);
      removeEventListener("pageshow", check);
      channel.close();
    };
  }, []);
  useEffect(() => {
    if (!user?.sid) return;
    let last = Date.now();
    const activity = () => {
      if (Date.now() - last > 60000) {
        last = Date.now();
        void refresh();
      }
    };
    const interval = setInterval(() => {
      if (Date.now() - last >= 86400000) expired();
    }, 30000);
    addEventListener("pointerdown", activity);
    addEventListener("keydown", activity);
    return () => {
      clearInterval(interval);
      removeEventListener("pointerdown", activity);
      removeEventListener("keydown", activity);
    };
  }, [user?.sid]);
  if (user) return children(user, refresh);
  const titles = {
    login: "Welcome back",
    setup: "Set up Pantry",
    enroll: "Register a passkey",
    recover: "Recover administrator",
  };
  return (
    <main className="gate">
      <div className="gate-theme">
        <ThemeButton
          dark={dark}
          toggle={() => {
            const value = dark ? "light" : "dark";
            document.documentElement.dataset.theme = value;
            localStorage.setItem("pantry.theme", value);
            setDark(!dark);
          }}
        />
      </div>
      <div className="login-card">
        <div className="wordmark">
          <img width="58" height="58" alt="" src="/assets/pantry.svg" />
          Pantry
        </div>
        {!loading && (
          <form
            key={mode}
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setMessage("");
              try {
                const result = await ceremony(mode, name, label, key);
                setKey("");
                setLabel("");
                if (mode === "login") {
                  if (["/setup", "/enroll"].includes(location.pathname))
                    history.replaceState(null, "", "/");
                  await refresh();
                } else {
                  setMessage(
                    result.code
                      ? "Match code " +
                          result.code +
                          " with " +
                          (mode === "recover"
                            ? "the cluster operator"
                            : "your administrator") +
                          " within five minutes. Sign in after approval."
                      : "Passkey registered. Sign in to open Pantry.",
                  );
                  setMode("login");
                  history.replaceState(null, "", "/");
                }
              } catch (err) {
                setMessage(describe(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            <h1>{titles[mode]}</h1>
            {mode === "setup" && (
              <label>
                First administrator enrollment key
                <input
                  type="password"
                  autoComplete="one-time-code"
                  required
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                />
              </label>
            )}
            <label>
              Username
              <input
                autoComplete="username"
                required
                maxLength={64}
                pattern="[a-zA-Z0-9._\-]+"
                value={name}
                onChange={(e) => setName(e.target.value.trim())}
              />
            </label>
            {mode !== "login" && (
              <label>
                Passkey name
                <input
                  placeholder="My phone"
                  autoComplete="off"
                  required
                  maxLength={48}
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                />
              </label>
            )}
            {message && <p role="status">{message}</p>}
            <button type="submit" className="primary" disabled={busy}>
              {busy
                ? "Waiting for passkey…"
                : mode === "login"
                  ? "Sign in with passkey"
                  : "Create passkey"}
            </button>
            {mode !== "setup" && (
              <button
                type="button"
                className="plain"
                disabled={busy}
                onClick={() => {
                  setMessage("");
                  setMode(mode === "login" ? "enroll" : "login");
                }}
              >
                {mode === "login"
                  ? "Set up an invited account"
                  : "Back to sign in"}
              </button>
            )}
            {mode === "enroll" && (
              <button
                type="button"
                className="plain"
                onClick={() => setMode("recover")}
              >
                Last administrator recovery
              </button>
            )}
          </form>
        )}
        <div className="gate-cat">
          <NappingCat />
        </div>
      </div>
    </main>
  );
}

type Member = {
  id: string;
  name: string;
  admin: number;
  disabled: number;
  grants: Record<string, string>;
  keys: number;
};
type AdminData = {
  roots: LocationInfo[];
  users: Member[];
  pending: { id: string; code: string; label: string }[];
};
export function Account({
  me,
  close,
  refresh,
}: {
  me: Me;
  close: () => void;
  refresh: () => void;
}) {
  const [admin, setAdmin] = useState<AdminData>();
  const home = homeLocation(me);
  const [team, setTeam] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [label, setLabel] = useState("");
  const [name, setName] = useState("");
  const [manager, setManager] = useState(false);
  const load = () =>
    api<AdminData>("admin")
      .then(setAdmin)
      .catch((e) => setError(describe(e)));
  useEffect(() => {
    if (team) void load();
  }, [team]);
  async function perform(fn: () => Promise<unknown>, verify = true) {
    setBusy(true);
    setError("");
    try {
      if (verify) await ceremony("verify", me.name);
      await fn();
      if (team) await load();
      else refresh();
    } catch (err) {
      setError(describe(err));
    } finally {
      setBusy(false);
    }
  }
  const edit = (action: string, id: string, data = {}) =>
    perform(() => api("admin", { action, id, ...data }));
  return (
    <Modal title={team ? "Users and access" : "Account settings"} close={close}>
      <fieldset className="account-panel" disabled={busy}>
        {me.admin && (
          <button
            className="secondary"
            onClick={() => {
              setError("");
              setTeam(!team);
            }}
          >
            {team ? "My account" : "Manage users"}
          </button>
        )}
        {busy && <Loading>Saving changes…</Loading>}
        {error && <p role="alert">{error}</p>}
        {team ? (
          <>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void edit("create", "", { name, admin: manager });
                setName("");
              }}
            >
              <h3>Create account</h3>
              <input
                aria-label="New username"
                required
                placeholder="Username"
                autoComplete="off"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <label>
                <input
                  type="checkbox"
                  checked={manager}
                  onChange={(e) => setManager(e.target.checked)}
                />{" "}
                Administrator
              </label>
              <button className="primary">Create account</button>
            </form>
            <p className="muted">
              Ask the user to open /enroll and register a passkey. Compare their
              code before approving.
            </p>
            <button className="secondary" onClick={load}>
              Refresh requests
            </button>
            {admin?.users.map((user) => (
              <div className="account-row" key={user.id}>
                <h3>
                  {user.name} {user.admin ? "· Admin" : ""}
                </h3>
                <p className="muted">
                  {user.disabled
                    ? "Disabled"
                    : user.keys
                      ? user.keys + " passkey(s)"
                      : "Awaiting enrollment"}
                </p>
                {user.id !== me.id && (
                  <>
                    {admin.pending
                      .filter((p) => p.id === user.id)
                      .map((p) => (
                        <button
                          key={p.code}
                          className="primary"
                          onClick={() => void edit("approve", p.code)}
                        >
                          Approve {p.label} · {p.code}
                        </button>
                      ))}
                    {admin.roots.map((r) => (
                      <label key={r.id} className="grant">
                        {r.name}
                        <select
                          aria-label={user.name + " access to " + r.name}
                          value={user.grants[r.id] || ""}
                          onChange={(e) => {
                            const grants = { ...user.grants };
                            if (e.target.value) grants[r.id] = e.target.value;
                            else delete grants[r.id];
                            void edit("grant", user.id, { grants });
                          }}
                        >
                          <option value="">No access</option>
                          <option value="read">Read</option>
                          {r.access === "write" && (
                            <option value="write">Read and write</option>
                          )}
                        </select>
                      </label>
                    ))}
                    <div className="flex gap-2 flex-wrap">
                      <button
                        className="secondary"
                        onClick={() =>
                          void edit(
                            user.disabled ? "enable" : "disable",
                            user.id,
                          )
                        }
                      >
                        {user.disabled ? "Enable" : "Disable"}
                      </button>
                      {user.keys > 0 && (
                        <button
                          className="secondary"
                          onClick={() => {
                            if (
                              confirm(
                                "Revoke all passkeys and sessions for " +
                                  user.name +
                                  "?",
                              )
                            )
                              void edit("reset", user.id);
                          }}
                        >
                          Reset passkeys
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            ))}
          </>
        ) : (
          <>
            {home && me.locations.length > 1 && (
              <div className="flex items-center justify-between gap-3">
                <h3 className="shrink-0">My files</h3>
                <Popup
                  button={
                    <button
                      className="secondary min-w-0"
                      aria-label={"My files location: " + home.name}
                    >
                      <Server width={17} height={17} />
                      <span className="truncate">{home.name}</span>
                      <ChevronDown width={16} height={16} />
                    </button>
                  }
                >
                  {me.locations.map((location) => (
                    <Choice
                      key={location.id}
                      checked={home.id === location.id}
                      onClick={() => {
                        if (home.id !== location.id)
                          void perform(
                            () =>
                              api("account", {
                                action: "home",
                                id: location.id,
                              }),
                            false,
                          );
                      }}
                    >
                      {location.access === "read" ? <Lock /> : <Server />}
                      {location.name}
                    </Choice>
                  ))}
                </Popup>
              </div>
            )}
            <h3>{me.name} · Passkeys</h3>
            {me.credentials.map((k) => (
              <div className="flex items-center gap-1" key={k.id}>
                <span className="grow">{k.label}</span>
                <button
                  className="tool"
                  aria-label={"Rename passkey " + k.label}
                  title="Rename passkey"
                  onClick={() => {
                    const name = prompt("Passkey name", k.label);
                    if (name)
                      void perform(() =>
                        api("account", { action: "rename", id: k.id, name }),
                      );
                  }}
                >
                  <Pencil width={17} height={17} />
                </button>
                <button
                  className="tool passkey-remove"
                  aria-label={"Remove passkey " + k.label}
                  title={
                    me.credentials.length === 1
                      ? "Add another passkey before removing this one"
                      : "Remove passkey"
                  }
                  disabled={me.credentials.length === 1}
                  onClick={() =>
                    void perform(() =>
                      api("account", { action: "remove", id: k.id }),
                    )
                  }
                >
                  <Trash width={17} height={17} />
                </button>
              </div>
            ))}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void perform(() => ceremony("add", me.name, label));
                setLabel("");
              }}
            >
              <input
                aria-label="New passkey name"
                placeholder="Backup passkey name"
                required
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
              <button className="secondary">Add passkey</button>
            </form>
            <h3>Sessions</h3>
            {me.sessions.map((s) => (
              <div className="account-row" key={s.id}>
                <p>{s.id === me.sid ? "This browser" : s.device}</p>
                <span className="muted">
                  {new Date(s.touched * 1000).toLocaleString()}
                </span>
                {s.id !== me.sid && (
                  <button
                    className="plain"
                    onClick={() =>
                      void perform(
                        () => api("account", { action: "revoke", id: s.id }),
                        false,
                      )
                    }
                  >
                    Revoke
                  </button>
                )}
              </div>
            ))}
            <button
              className="secondary"
              onClick={() =>
                void perform(() => api("account", { action: "all" }), false)
              }
            >
              Sign out everywhere
            </button>
            <button
              className="primary"
              onClick={() =>
                void perform(async () => {
                  await api("logout", {});
                  expired();
                }, false)
              }
            >
              Sign out
            </button>
          </>
        )}
      </fieldset>
    </Modal>
  );
}
