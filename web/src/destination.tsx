import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Check,
  ChevronRight,
  Close,
  FolderPlus,
  Pencil,
  Server,
} from "pixelarticons/react";
import { api, describe, type Me } from "./api";
import { FolderArt } from "./art";
import { Modal } from "./controls";
import type { Entry } from "./files";
import { useDelayed } from "./loading";

export type Destination = {
  group?: Entry[];
  item: Entry;
  mode: "copy" | "move";
};
type Page = { items: Entry[]; total: number };
type Query = { path: string; offset: number };

function validName(name: string) {
  return (
    !!name.trim() &&
    !/[\\/]/.test(name) &&
    ![".", "..", ".zfs", ".pantry"].includes(name)
  );
}

export function ChooseDestination({
  job,
  me,
  close,
  submit,
  onCreate,
}: {
  job: Destination;
  me: Me;
  close: () => void;
  submit: (dest: string) => void;
  onCreate: () => void;
}) {
  const sources = job.group ?? [job.item];
  const roots = me.locations.filter(
    (r) =>
      r.access === "write" &&
      (job.mode === "copy" ||
        sources.every((f) => f.parent.split("/")[0] === r.id)),
  );
  const blocked = (path: string) =>
    sources.some(
      (f) =>
        f.kind === "folder" && (path === f.id || path.startsWith(f.id + "/")),
    );
  const initial =
    roots.some((r) => job.item.parent.split("/")[0] === r.id) &&
    !blocked(job.item.parent)
      ? job.item.parent
      : roots.length === 1
        ? roots[0].id
        : "";
  const [query, setQuery] = useState<Query>({ path: initial, offset: 0 });
  const [result, setResult] = useState<Page & { query: Query }>();
  const [problem, setProblem] = useState("");
  const [edit, setEdit] = useState<"new" | "name">();
  const [name, setName] = useState(job.item.name);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  const path = query.path;
  const pending = !!path && !problem && result?.query !== query;
  const slow = useDelayed(pending ? query : undefined);
  const scroller = useRef<HTMLDivElement>(null);
  const crumbs = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const nav = crumbs.current;
    if (nav) nav.scrollTop = nav.scrollHeight;
  }, [path]);
  const parts = path ? path.split("/") : [];
  const action = job.mode === "copy" ? "Copy" : "Move";
  const same = job.group
    ? sources.some((f) => f.parent === path)
    : job.item.id === path + "/" + name;
  const ready =
    !!path &&
    !pending &&
    !problem &&
    !edit &&
    !blocked(path) &&
    roots.some((r) => r.id === parts[0]);
  useEffect(() => {
    if (!query.path) return;
    const controller = new AbortController();
    const params = new URLSearchParams({
      path: query.path,
      filter: "folder",
      sort: "1",
      offset: String(query.offset),
    });
    void api<Page>("files?" + params, undefined, controller.signal)
      .then((page) => {
        if (controller.signal.aborted) return;
        if (!query.offset) scroller.current?.scrollTo(0, 0);
        setResult((prev) => ({
          query,
          total: page.total,
          items:
            query.offset && prev?.query.path === query.path
              ? [...prev.items, ...page.items]
              : page.items,
        }));
      })
      .catch((e) => {
        if (!controller.signal.aborted) setProblem(describe(e));
      });
    return () => controller.abort();
  }, [query]);
  function go(path: string, offset = 0) {
    setProblem("");
    setFailure("");
    setEdit(undefined);
    setQuery({ path, offset });
  }
  async function save() {
    if (!validName(draft) || saving) return;
    if (edit === "name") {
      setName(draft);
      setEdit(undefined);
      return;
    }
    const dest = path + "/" + draft;
    setSaving(true);
    try {
      await api("files", { action: "mkdir", path: dest });
      onCreate();
      go(dest);
    } catch (e) {
      setFailure(describe(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Modal title={action + " to"} close={close}>
      {!roots.length ? (
        <p>No writable location.</p>
      ) : (
        <div className="destination">
          <div className="picker-source">
            <span className="truncate" title={job.group ? undefined : name}>
              {job.group ? sources.length + " selected" : name}
            </span>
            {!job.group && (
              <button
                className="tool"
                aria-label="Change destination name"
                title="Change destination name"
                disabled={!!edit}
                onClick={() => {
                  setDraft(name);
                  setEdit("name");
                }}
              >
                <Pencil width={16} height={16} />
              </button>
            )}
          </div>
          <nav aria-label="Destination" className="picker-path">
            <button
              className="tool"
              aria-label="Up one level"
              title="Up one level"
              disabled={!!edit || parts.length <= (roots.length > 1 ? 0 : 1)}
              onClick={() => go(parts.slice(0, -1).join("/"))}
            >
              <ArrowUp width={18} height={18} />
            </button>
            <div className="picker-crumbs" ref={crumbs}>
              {path && roots.length > 1 && (
                <span>
                  <button disabled={!!edit} onClick={() => go("")}>
                    Locations
                  </button>
                </span>
              )}
              {!path && <strong>Locations</strong>}
              {parts.map((part, i) => {
                const label =
                  i === 0 ? roots.find((r) => r.id === part)?.name : part;
                const current = i === parts.length - 1;
                return (
                  <span key={i}>
                    {i === 0 ? (
                      <Server width={16} height={16} />
                    ) : (
                      <ChevronRight width={14} height={14} />
                    )}
                    {current ? (
                      <strong aria-current="location" title={label}>
                        {label}
                      </strong>
                    ) : (
                      <button
                        disabled={!!edit}
                        title={label}
                        onClick={() => go(parts.slice(0, i + 1).join("/"))}
                      >
                        {label}
                      </button>
                    )}
                  </span>
                );
              })}
            </div>
            <button
              className="tool"
              title="New folder"
              aria-label="New destination folder"
              disabled={!ready}
              onClick={() => {
                setDraft("");
                setEdit("new");
              }}
            >
              <FolderPlus width={19} height={19} />
            </button>
          </nav>
          {edit && (
            <form
              className="picker-edit"
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <input
                autoFocus
                className="field"
                placeholder={edit === "new" ? "Folder name" : "Name"}
                aria-label={edit === "new" ? "Folder name" : "Destination name"}
                value={draft}
                onFocus={(e) => e.target.select()}
                onChange={(e) => {
                  setDraft(e.target.value);
                  setFailure("");
                }}
                required
                disabled={saving}
              />
              <button
                className="tool"
                type="submit"
                disabled={!validName(draft) || saving}
                aria-label={edit === "new" ? "Create folder" : "Save name"}
              >
                <Check width={19} height={19} />
              </button>
              <button
                className="tool"
                type="button"
                disabled={saving}
                aria-label="Cancel edit"
                onClick={() => {
                  setEdit(undefined);
                  setFailure("");
                }}
              >
                <Close width={18} height={18} />
              </button>
            </form>
          )}
          {failure && <p role="alert">{failure}</p>}
          <div
            className="picker-list"
            ref={scroller}
            aria-busy={pending}
            inert={pending || !!edit}
          >
            {!path ? (
              roots.map((r) => (
                <button key={r.id} onClick={() => go(r.id)}>
                  <Server width={20} height={20} />
                  <span className="truncate">{r.name}</span>
                  <ChevronRight />
                </button>
              ))
            ) : problem ? (
              <p role="alert">
                {problem}{" "}
                <button className="plain" onClick={() => go(path)}>
                  Retry
                </button>
              </p>
            ) : (
              <>
                {result?.items.map((f) => (
                  <button
                    key={f.id}
                    title={
                      blocked(f.id)
                        ? "Cannot put a folder inside itself"
                        : f.name
                    }
                    disabled={blocked(f.id)}
                    onClick={() => go(f.id)}
                  >
                    <FolderArt id={f.name.toLowerCase()} color={f.color} />
                    <span className="truncate">{f.name}</span>
                    <ChevronRight />
                  </button>
                ))}
                {result && !result.total && <p>No subfolders</p>}
                {result && result.total > result.items.length && (
                  <button
                    className="plain"
                    onClick={() => go(path, result.items.length)}
                  >
                    Show more folders
                  </button>
                )}
              </>
            )}
          </div>
          <footer>
            <span className="muted text-xs" role="status">
              {slow ? "Opening…" : ready && same ? "Already here" : ""}
            </span>
            <button className="secondary" onClick={close}>
              Cancel
            </button>
            <button
              className="primary"
              disabled={!ready || same}
              onClick={() => submit(job.group ? path : path + "/" + name)}
            >
              {action} here
            </button>
          </footer>
        </div>
      )}
    </Modal>
  );
}
