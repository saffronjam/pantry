import { useEffect, useState } from "react";
import { api, describe } from "./api";
import { Modal } from "./controls";
import { useDelayed } from "./loading";

type Settings = { concurrentUploads: number };

export function useUploadLimit(
  initial: number,
  open: boolean,
  pending: boolean,
) {
  const [limit, changeLimit] = useState(initial);
  useEffect(() => changeLimit(initial), [initial]);
  useEffect(() => {
    if (!pending && !open) return;
    // Keep an existing queue in step with edits in another tab or account.
    // The server also enforces the limit while this browser is catching up.
    const request = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const settings = await api<Settings>(
          "server-settings",
          undefined,
          request.signal,
        );
        if (!request.signal.aborted) changeLimit(settings.concurrentUploads);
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
  return { limit, changeLimit };
}

export function ServerSettings({
  limit,
  save,
  close,
}: {
  limit: number;
  save: (value: number) => void;
  close: () => void;
}) {
  const [choice, setChoice] = useState<number>();
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  const slow = useDelayed(saving || undefined);
  const value = choice ?? limit;
  async function submit() {
    if (saving || value === limit) return;
    setSaving(true);
    setFailure("");
    try {
      const confirmed = await api<Settings>("server-settings", {
        concurrentUploads: value,
      });
      save(confirmed.concurrentUploads);
      close();
    } catch (e) {
      setFailure(describe(e));
      setSaving(false);
    }
  }
  return (
    <Modal title="Server settings" close={close} busy={saving} focusTitle>
      <form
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
        {failure && (
          <p className="mt-4 danger" role="alert">
            {failure}
          </p>
        )}
        <footer className="flex items-center justify-end gap-2 mt-6">
          <button
            type="button"
            className="secondary"
            disabled={saving}
            onClick={close}
          >
            Cancel
          </button>
          <button
            className="primary"
            type="submit"
            disabled={saving || limit === value}
          >
            {slow ? <span role="status">Saving…</span> : "Save"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
