import { useState } from "react";
import { ArrowRight, Lock } from "pixelarticons/react";
import { api, ceremony, describe } from "./api";
import { FolderArt } from "./art";
import { Modal } from "./controls";
import type { Entry } from "./files";
import { FileIcon } from "./preview";
import { useDelayed } from "./loading";

const octal = (mode: number) => mode.toString(8).padStart(3, "0");

export function usePermissionMode(
  original: number,
  clearFailure: () => void,
  folder = true,
  originalMixed = 0,
) {
  const [draft, setDraft] = useState<{
    mode: number;
    mixed: number;
    digits?: string;
  }>();
  const { mode, mixed } = draft ?? { mode: original, mixed: originalMixed };
  const digits = draft?.digits ?? (mixed ? "" : octal(mode));
  const invalid =
    draft?.digits !== undefined
      ? "Enter three digits from 0 to 7."
      : !(mode & 0o400)
        ? "Keep Read for the owner so Pantry can open this item."
        : folder && !(mode & 0o100)
          ? "Keep Enter for the owner so Pantry can open this folder."
          : "";
  function edit(value: string) {
    setDraft(
      /^[0-7]{3}$/.test(value)
        ? { mode: parseInt(value, 8), mixed: 0 }
        : { mode, mixed, digits: value },
    );
    clearFailure();
  }
  function toggle(bit: number) {
    // A bit that differs across the selection cycles through on, off and unchanged.
    if (originalMixed & bit && !((mode | mixed) & bit)) {
      setDraft({ mode, mixed: mixed | bit });
    } else {
      setDraft({ mode: mode ^ bit, mixed: mixed & ~bit });
    }
    clearFailure();
  }
  return {
    original,
    originalMixed,
    mode,
    mixed,
    digits,
    invalid,
    edit,
    toggle,
  };
}

export function PermissionEditor({
  value,
  items,
}: {
  value: ReturnType<typeof usePermissionMode>;
  items?: Entry[];
}) {
  const {
    original,
    originalMixed,
    mode,
    mixed,
    digits,
    invalid,
    edit,
    toggle,
  } = value;
  const item = items?.[0];
  const folder = !item || item.kind === "folder";
  const rights = ["Read", "Write", folder ? "Enter" : "Execute"];
  const multiple = items && items.length > 1;
  const name = multiple
    ? items.length + (folder ? " folders" : " files")
    : item?.name;
  const parent = items?.every((entry) => entry.parent === item?.parent)
    ? item?.parent
    : "Multiple locations";
  return (
    <>
      <div
        className={
          item ? "permission-target flex items-center gap-3" : "default-modes"
        }
      >
        {item && (
          <>
            {folder ? (
              <FolderArt color={item.color} />
            ) : (
              <FileIcon
                kind={
                  items?.every((entry) => entry.kind === item.kind)
                    ? item.kind
                    : "other"
                }
                size={32}
              />
            )}
            <div className="min-w-0 grow">
              <div className="truncate font-semibold" title={name}>
                {name}
              </div>
              <div className="truncate muted text-sm" title={parent}>
                {parent}
              </div>
            </div>
          </>
        )}
        <label className="flex items-center gap-2 text-sm muted">
          {!item ? (
            "Folders"
          ) : !originalMixed && mode !== original ? (
            <span className="flex items-center gap-1">
              {octal(original)}
              <ArrowRight width={14} height={14} />
            </span>
          ) : (
            "Mode"
          )}
          <input
            aria-label={item ? "Octal mode" : "Folders (octal mode)"}
            className="field"
            inputMode="numeric"
            maxLength={3}
            placeholder={mixed ? "Mixed" : undefined}
            value={digits}
            aria-invalid={!!invalid}
            aria-description={invalid || undefined}
            onChange={(e) => edit(e.target.value)}
          />
        </label>
        {!item && (
          <label className="flex items-center gap-2 text-sm muted">
            Files
            <output className="field">
              {invalid ? "" : octal(mode & 0o666)}
            </output>
          </label>
        )}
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
                {item && !multiple && row < 2 && (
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
                        ref={(input) => {
                          if (input) input.indeterminate = !!(mixed & bit);
                        }}
                        onChange={() => toggle(bit)}
                      />
                    </label>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export function Permissions({
  items,
  close,
  refresh,
  saved,
}: {
  items: Entry[];
  close: () => void;
  refresh: () => void;
  saved: () => void;
}) {
  const folder = items[0].kind === "folder";
  const original = items.reduce((all, item) => all & item.mode, 0o777);
  const originalMixed =
    items.reduce((any, item) => any | item.mode, 0) & 0o777 & ~original;
  const restricted = items.find(
    (item) => !item.owned || (!folder && item.mode & 0o6000),
  );
  const editable = !restricted;
  const [recursive, setRecursive] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  const slow = useDelayed(saving || undefined);
  const editor = usePermissionMode(
    original,
    () => setFailure(""),
    folder,
    originalMixed,
  );
  const { invalid, mode, mixed } = editor;
  const disabled =
    !editable ||
    saving ||
    !!invalid ||
    (!recursive && mode === original && mixed === originalMixed);
  async function save() {
    if (disabled) return;
    setSaving(true);
    setFailure("");
    try {
      await ceremony({ kind: "verify" });
      await api("permissions", {
        items: items.map(({ id, version }) => ({ path: id, version })),
        mode,
        mask: 0o777 & ~mixed,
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
    <Modal title="Edit permissions" close={close} busy={saving} focusTitle>
      <form
        className="permissions"
        aria-busy={saving}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <fieldset disabled={saving || !editable}>
          <PermissionEditor value={editor} items={items} />
          {!!originalMixed && (
            <p className="text-sm muted mt-3">
              A dash keeps each item’s current permission.
            </p>
          )}
          {editable && folder && (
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
        {restricted ? (
          <p className="mt-4 break-words">
            {!restricted.owned ? (
              <>
                Pantry doesn’t own{" "}
                {items.length > 1 ? (
                  <strong>{restricted.name}</strong>
                ) : folder ? (
                  "this folder"
                ) : (
                  "this file"
                )}
                . Only its owner can change permissions on the server.
              </>
            ) : (
              <>
                Pantry can’t change permissions on{" "}
                <strong>{restricted.name}</strong> because it has setuid or
                setgid enabled.
              </>
            )}
          </p>
        ) : failure ? (
          <p className="mt-4 danger" role="alert">
            {failure}
          </p>
        ) : !invalid && (mode & 0o002) !== 0 ? (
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
            {editable ? "Cancel" : "Done"}
          </button>
          {editable && (
            <button type="submit" className="primary" disabled={disabled}>
              <Lock width={16} height={16} aria-hidden="true" />
              {slow ? <span role="status">Saving…</span> : "Save permissions"}
            </button>
          )}
        </footer>
      </form>
    </Modal>
  );
}
