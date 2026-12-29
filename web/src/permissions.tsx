import { useState } from "react";
import { ArrowRight, Lock } from "pixelarticons/react";
import { api, ceremony, describe } from "./api";
import { FolderArt } from "./art";
import { Modal } from "./controls";
import type { Entry } from "./files";
import { useDelayed } from "./loading";

const rights = ["Read", "Write", "Enter"];
const octal = (mode: number) => mode.toString(8).padStart(3, "0");

export function Permissions({
  item,
  close,
  refresh,
  saved,
}: {
  item: Entry;
  close: () => void;
  refresh: () => void;
  saved: () => void;
}) {
  const original = item.mode & 0o777;
  const [mode, setMode] = useState(original);
  const [digits, setDigits] = useState(octal(original));
  const [recursive, setRecursive] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  const slow = useDelayed(saving || undefined);
  const invalid = !/^[0-7]{3}$/.test(digits)
    ? "Enter three digits from 0 to 7."
    : (mode & 0o500) !== 0o500
      ? "Keep Read and Enter for the owner so Pantry can open this folder."
      : "";
  const disabled =
    !item.owned || saving || !!invalid || (!recursive && mode === original);
  function edit(value: string) {
    setDigits(value);
    if (/^[0-7]{3}$/.test(value)) setMode(parseInt(value, 8));
    setFailure("");
  }
  async function save() {
    if (disabled) return;
    setSaving(true);
    setFailure("");
    try {
      await ceremony({ kind: "verify" });
      await api("permissions", {
        path: item.id,
        version: item.version,
        mode,
        recursive,
      });
      saved();
    } catch (e) {
      setFailure(describe(e));
    } finally {
      setSaving(false);
      refresh();
    }
  }
  return (
    <Modal title="Edit permissions" close={close} busy={saving}>
      <form
        className="permissions"
        aria-busy={saving}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <fieldset disabled={saving || !item.owned}>
          <div className="permission-folder flex items-center gap-3">
            <FolderArt color={item.color} />
            <div className="min-w-0 grow">
              <div className="truncate font-semibold" title={item.name}>
                {item.name}
              </div>
              <div className="truncate muted text-sm" title={item.parent}>
                {item.parent}
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm muted">
              {mode !== original ? (
                <span className="flex items-center gap-1">
                  {octal(original)}
                  <ArrowRight width={14} height={14} />
                </span>
              ) : (
                "Mode"
              )}
              <input
                aria-label="Octal mode"
                className="field"
                inputMode="numeric"
                maxLength={3}
                value={digits}
                aria-invalid={!!invalid}
                onChange={(e) => edit(e.target.value)}
              />
            </label>
          </div>
          <table>
            <thead>
              <tr>
                <th scope="col">Access</th>
                {rights.map((right) => (
                  <th scope="col" key={right}>
                    {right}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {["Owner", "Group", "Others"].map((role, row) => (
                <tr key={role}>
                  <th scope="row">
                    {role}
                    {row < 2 && (
                      <span className="muted">
                        {row === 0 ? item.uid : item.gid}
                      </span>
                    )}
                  </th>
                  {rights.map((right, column) => {
                    const bit = 0o400 >> (row * 3 + column);
                    return (
                      <td key={right}>
                        <label className="list-check">
                          <input
                            type="checkbox"
                            aria-label={role + " " + right.toLowerCase()}
                            checked={!!(mode & bit)}
                            onChange={() => edit(octal(mode ^ bit))}
                          />
                        </label>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted text-sm">
            To browse a folder, apps need both Read and Enter.
          </p>
          {item.owned && (
            <label className="include-contents flex gap-2.5">
              <span className="list-check">
                <input
                  type="checkbox"
                  aria-label="Include subfolders and files"
                  checked={recursive}
                  onChange={(e) => setRecursive(e.target.checked)}
                />
              </span>
              <span>
                Include subfolders and files
                <span className="block text-sm muted mt-1">
                  Apply the Group and Others settings to everything inside.
                  Enter applies only to folders.
                </span>
              </span>
            </label>
          )}
        </fieldset>
        {!item.owned ? (
          <p className="mt-4">
            Pantry doesn’t own this folder. Only its owner can change
            permissions on the server.
          </p>
        ) : invalid || failure ? (
          <p className="mt-4 danger" role="alert">
            {invalid || failure}
          </p>
        ) : mode & 0o002 ? (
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
            {item.owned ? "Cancel" : "Done"}
          </button>
          {item.owned && (
            <button type="submit" className="primary" disabled={disabled}>
              <Lock width={16} height={16} />
              {slow ? <span role="status">Saving…</span> : "Save permissions"}
            </button>
          )}
        </footer>
      </form>
    </Modal>
  );
}
