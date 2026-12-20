import { Pencil, Trash, ChevronDown, Server, Lock } from "pixelarticons/react";
import { useEffect, useState, type ReactNode } from "react";
import { api, ceremony, describe, expired, homeLocation, type Me } from "./api";
import { Choice, Modal, Popup, ThemeButton } from "./controls";
import { Loading } from "./loading";
import { NappingCat } from "./art";

export function Gate({
  children,
}: {
  children: (me: Me, refresh: () => void) => ReactNode;
}) {
  const [user, setUser] = useState<Me>();
  const [mode, setMode] = useState<"setup" | "login">("login");
  const [legacy, setLegacy] = useState(false);
  const [failed, setFailed] = useState(false);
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
      setName("");
      setLegacy(false);
      setFailed(false);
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
                await ceremony(
                  mode,
                  mode === "setup" || legacy ? name : "",
                  label,
                  key,
                );
                setKey("");
                setLabel("");
                setName("");
                setLegacy(false);
                setFailed(false);
                if (mode === "login") {
                  if (location.pathname === "/setup")
                    history.replaceState(null, "", "/");
                  await refresh();
                } else {
                  setMessage("Passkey registered. Sign in to open Pantry.");
                  setMode("login");
                  history.replaceState(null, "", "/");
                }
              } catch (err) {
                if (mode === "login") setFailed(true);
                setMessage(describe(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            <h1>{mode === "setup" ? "Set up Pantry" : "Welcome back"}</h1>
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
            {(mode === "setup" || legacy) && (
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
            )}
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
              {mode === "login" ? "Sign in with passkey" : "Create passkey"}
            </button>
            {busy && <Loading>Waiting for passkey…</Loading>}
            {failed && mode === "login" && (
              <button
                type="button"
                className="plain"
                disabled={busy}
                onClick={() => {
                  setLegacy(!legacy);
                  setMessage("");
                  setName("");
                }}
              >
                {legacy
                  ? "Back to passkey sign-in"
                  : "Use a username with an older key"}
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

export function Account({
  me,
  close,
  refresh,
}: {
  me: Me;
  close: () => void;
  refresh: () => void;
}) {
  const home = homeLocation(me);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [label, setLabel] = useState("");
  async function perform(fn: () => Promise<unknown>, verify = true) {
    setBusy(true);
    setError("");
    try {
      if (verify) await ceremony("verify");
      await fn();
      refresh();
    } catch (err) {
      setError(describe(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="Account settings" close={close}>
      <fieldset className="account-panel" disabled={busy}>
        {busy && <Loading>Saving changes…</Loading>}
        {error && <p role="alert">{error}</p>}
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
            void perform(() => ceremony("add", "", label));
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
      </fieldset>
    </Modal>
  );
}

// The server console owns this one-off ceremony. No enrollment request or
// credential response goes to the running Pantry service.
function consoleOptions() {
  try {
    const encoded = location.hash.slice("#passkey=".length);
    if (encoded.length > 8192) return;
    const raw = atob(encoded.replaceAll("-", "+").replaceAll("_", "/"));
    const { rp, challenge, user, pubKeyCredParams } = JSON.parse(
      raw,
    ) as PublicKeyCredentialCreationOptionsJSON;
    if (rp.id !== location.hostname || !/^[a-z0-9._-]{1,64}$/.test(user.name))
      return;
    return PublicKeyCredential.parseCreationOptionsFromJSON({
      rp: { id: location.hostname, name: "Pantry" },
      user: { id: user.id, name: user.name, displayName: user.name },
      challenge,
      pubKeyCredParams,
      attestation: "none",
      authenticatorSelection: {
        residentKey: "required",
        requireResidentKey: true,
        userVerification: "required",
      },
    });
  } catch {
    return;
  }
}
export function ConsoleRegistration() {
  const [options] = useState(consoleOptions);
  const [answer, setAnswer] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    history.replaceState(null, "", "/");
  }, []);
  async function create() {
    if (!options) return;
    setBusy(true);
    setError("");
    try {
      const credential = await navigator.credentials.create({
        publicKey: options,
      });
      if (!(credential instanceof PublicKeyCredential))
        throw new Error("Passkey unavailable.");
      setAnswer(JSON.stringify(credential.toJSON()));
    } catch (e) {
      setError(describe(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="gate">
      <div className="login-card">
        <div className="wordmark">
          <img width="58" height="58" alt="" src="/assets/pantry.svg" />
          Pantry
        </div>
        <div className="flex flex-col gap-4">
          {!options ? (
            <p>
              Invalid registration link. Start again from the server console.
            </p>
          ) : answer ? (
            <>
              <h1>Finish in the server console</h1>
              <p>
                Paste this response into the same command that generated your
                link. Keep it private.
              </p>
              <textarea
                readOnly
                aria-label="Passkey response"
                value={answer}
                rows={3}
                onFocus={(e) => e.currentTarget.select()}
              />
              <button
                type="button"
                className="secondary"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(answer);
                    setCopied(true);
                    setError("");
                  } catch {
                    setError("Select the response and copy it manually.");
                  }
                }}
              >
                {copied ? "Copied" : "Copy response"}
              </button>
            </>
          ) : (
            <>
              <h1>Replace passkeys for {options.user.name}</h1>
              <p>
                Continue only if you started recovery yourself in the Pantry
                server console.
              </p>
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={create}
              >
                Create replacement passkey
              </button>
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <a className="plain text-center" href="/">
            Back to sign in
          </a>
        </div>
      </div>
    </main>
  );
}
