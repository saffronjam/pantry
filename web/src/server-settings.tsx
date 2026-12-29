import { useEffect, useState } from "react";
import { api, ceremony, describe, type ServerConfig } from "./api";
import { PermissionEditor, usePermissionMode } from "./permissions";
import { Lock } from "pixelarticons/react";
import { Modal } from "./controls";
import { useDelayed } from "./loading";

export function useServerSettings(
  initial: ServerConfig,
  open: boolean,
  pending: boolean,
) {
  const [config, changeConfig] = useState(initial);
  useEffect(() => changeConfig(initial), [initial]);
  useEffect(() => {
    if (!pending && !open) return;
    // Keep an existing queue in step with edits in another tab or account.
    // The server also enforces the limit while this browser is catching up.
    const request = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const settings = await api<ServerConfig>(
          "server-settings",
          undefined,
          request.signal,
        );
        if (!request.signal.aborted) changeConfig(settings);
      } catch {
        // Keep the last confirmed value if a background refresh fails.
      }
      if (!request.signal.aborted && pending) timer = setTimeout(refresh, 5000);
    }
    void refresh();
    return () => {
      request.abort();
      clearTimeout(timer);
    };
  }, [open, pending]);
  return { config, changeConfig };
}

export function ServerSettings({
  config,
  save,
  close,
}: {
  config: ServerConfig;
  save: (value: ServerConfig) => void;
  close: () => void;
}) {
  const [choice, setChoice] = useState<number>();
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  const slow = useDelayed(saving || undefined);
  const { concurrentUploads: limit, defaultPermissions: policy } = config;
  const [selected, select] = useState<"static" | "parent">();
  const source = selected ?? policy.source;
  const editor = usePermissionMode(
    policy.source === "static" ? policy.mode : 0o750,
    () => setFailure(""),
  );
  const invalid = source === "static" ? editor.invalid : "";
  const changed =
    source !== policy.source ||
    (source === "static" &&
      policy.source === "static" &&
      editor.mode !== policy.mode);
  const value = choice ?? limit;
  const disabled = saving || !!invalid || (!changed && value === limit);
  async function submit() {
    if (disabled) return;
    setSaving(true);
    setFailure("");
    try {
      const changes: Partial<ServerConfig> = {};
      if (value !== limit) changes.concurrentUploads = value;
      if (changed) {
        changes.defaultPermissions =
          source === "parent" ? { source } : { source, mode: editor.mode };
        await ceremony({ kind: "verify" });
      }
      const confirmed = await api<ServerConfig>("server-settings", changes);
      save(confirmed);
      close();
    } catch (e) {
      setFailure(describe(e));
      setSaving(false);
    }
  }
  return (
    <Modal title="Server settings" close={close} busy={saving} focusTitle>
      <form
        className="permissions server-settings"
        aria-busy={saving}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <fieldset disabled={saving}>
          <legend className="font-semibold">Concurrent uploads</legend>
          <p className="muted text-sm mt-1">
            Limit how many files can upload at once across all users.
          </p>
          <div className="upload-limit">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <label key={n}>
                <input
                  type="radio"
                  className="sr-only"
                  name="limit"
                  value={n}
                  checked={value === n}
                  onChange={() => {
                    setChoice(n);
                    setFailure("");
                  }}
                />
                <span>{n}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="creation-settings" disabled={saving}>
          <legend className="font-semibold">Default permissions</legend>
          <p className="muted text-sm mt-1">
            For new folders and files in all writable locations.
          </p>
          <div className="upload-limit permission-source">
            {(["static", "parent"] as const).map((option) => (
              <label key={option}>
                <input
                  type="radio"
                  name="permissions"
                  className="sr-only"
                  checked={source === option}
                  onChange={() => {
                    select(option);
                    setFailure("");
                  }}
                />
                <span>{option === "static" ? "Static" : "Parent"}</span>
              </label>
            ))}
          </div>
          {source === "static" ? (
            <PermissionEditor value={editor} />
          ) : (
            <p className="muted text-sm mt-4">
              New folders match their parent. Files inherit its read and write
              permissions.
            </p>
          )}
        </fieldset>
        {invalid || failure ? (
          <p className="mt-4 danger" role="alert">
            {invalid || failure}
          </p>
        ) : source === "static" && (editor.mode & 0o002) !== 0 ? (
          <p className="mt-4 danger">
            Other users on the server will have write access.
          </p>
        ) : null}
        <footer className="flex items-center justify-end gap-2 mt-6">
          <button
            type="button"
            className="secondary"
            disabled={saving}
            onClick={close}
          >
            Cancel
          </button>
          <button className="primary" type="submit" disabled={disabled}>
            {changed && <Lock width={16} height={16} />}
            {slow ? <span role="status">Saving…</span> : "Save"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
