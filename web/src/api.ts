export type LocationInfo = {
  id: string;
  name: string;
  default: boolean;
  access: "read" | "write";
  capacity: number;
  free: number;
};
export function homeLocation(me: Me) {
  return me.locations.find((r) => r.default) ?? me.locations[0];
}
export type ServerConfig = {
  concurrentUploads: number;
  defaultPermissions: { source: "static"; mode: number } | { source: "parent" };
};
export type Me = ServerConfig & {
  admin: boolean;
  id: string;
  name: string;
  sid: string;
  locations: LocationInfo[];
  credentials: { id: string; label: string; created: number }[];
  sessions: { id: string; device: string; touched: number }[];
};
export const base = "/api/v1/";
export function expired() {
  window.dispatchEvent(new Event("pantry-expired"));
}
export async function signOut() {
  await api("logout", {});
  expired();
}
export class RequestError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function request(url: string, init: RequestInit = {}) {
  const res = await fetch(base + url, {
    ...init,
    headers: { "X-Pantry": "1", ...init.headers },
    cache: "no-store",
  });
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith("auth/")) expired();
    const data = await res.json().catch(() => ({}));
    throw new RequestError(
      res.status,
      data.error || "Request failed (" + res.status + ")",
    );
  }
  return res;
}
export async function api<T = unknown>(
  url: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const res = await request(url, {
    signal,
    ...(body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
  return res.json();
}
type PasskeyRequest =
  | { kind: "login" | "verify" }
  | { kind: "setup"; name: string; label: string; key: string }
  | { kind: "add"; label: string };

export async function ceremony(request: PasskeyRequest) {
  if (!window.PublicKeyCredential?.parseCreationOptionsFromJSON)
    throw new Error(
      "Open Pantry in a current browser with passkey support over HTTPS.",
    );
  const data = await api<{
    publicKey: PublicKeyCredentialCreationOptionsJSON &
      PublicKeyCredentialRequestOptionsJSON;
  }>("auth/start", request);
  const cred =
    request.kind === "login" || request.kind === "verify"
      ? await navigator.credentials.get({
          publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(
            data.publicKey,
          ),
        })
      : await navigator.credentials.create({
          publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(
            data.publicKey,
          ),
        });
  if (!(cred instanceof PublicKeyCredential))
    throw new DOMException("Passkey verification cancelled.", "AbortError");
  return api<void>("auth/finish", cred.toJSON());
}
export function passkeyDismissed(err: unknown) {
  return (
    err instanceof DOMException &&
    (err.name === "NotAllowedError" || err.name === "AbortError")
  );
}
export function describe(err: unknown) {
  return passkeyDismissed(err)
    ? "Passkey request cancelled or unavailable."
    : err instanceof Error
      ? err.message
      : "Please try again.";
}
