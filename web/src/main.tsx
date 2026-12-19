import { Gate, Account } from "./account";
import { api, ceremony, describe, type Me } from "./api";
import { ChooseDestination, useTransfers, type Destination } from "./transfers";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import * as Dialog from "@radix-ui/react-dialog";
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  Bulletlist,
  Check,
  ChevronDown,
  ChevronRight,
  Close,
  FolderPlus,
  Grid2x22,
  Lock,
  Menu,
  Search,
  SlidersHorizontal,
  Upload,
} from "pixelarticons/react";
import {
  prepare,
  date,
  formatSize,
  kinds,
  sections,
  type Entry,
  type Kind,
} from "./files";
import {
  Choice,
  Divider,
  EntryPrompt,
  FileActions,
  Group,
  Popup,
  Sidebar,
  type PromptState,
} from "./controls";
import { FolderArt, Starred } from "./art";
import { FileIcon, Preview, Thumbnail } from "./preview";

const sortLabels = ["Date modified", "Name", "Size"] as const;
function App({ me, refresh }: { me: Me; refresh: () => void }) {
  const [items, setItems] = useState<Entry[]>([]);
  const [pins, setPins] = useState<Entry[]>([]);
  const [where, setWhere] = useState("home");
  const [target, setTarget] = useState<Destination>();
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [serial, update] = useState(0);
  const [loading, setLoading] = useState(false);
  const reload = () => update((s) => s + 1);
  const transfers = useTransfers(reload, (message) => setNotice({ message }));
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Kind | "all">("all");
  const [sort, setSort] = useState(0);
  const [reverse, setReverse] = useState(false);
  const [list, setList] = useState(
    () => localStorage.getItem("pantry.list") === "true",
  );
  useEffect(() => localStorage.setItem("pantry.list", String(list)), [list]);
  const [dark, setDark] = useState(
    () => document.documentElement.dataset.theme === "dark",
  );
  const [drawer, setDrawer] = useState(false);
  const [about, setAbout] = useState(false);
  const [quick, setQuick] = useState(false);
  const [preview, setPreview] = useState("");
  const [drag, setDrag] = useState(false);
  const [prompt, setPrompt] = useState<PromptState>();
  const [notice, setNotice] = useState<{
    message: string;
    undo?: () => void;
  }>();
  const input = useRef<HTMLInputElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const main = useRef<HTMLDivElement>(null);
  const depth = useRef(0);

  const searching = !!query.trim();
  const destination = where === "home" ? me.locations[0]?.id || "" : where;
  const path = where.split("/").map((_, i, a) => a.slice(0, i + 1).join("/"));
  const label = (id: string) =>
    Object.hasOwn(sections, id)
      ? sections[id]
      : (me.locations.find((l) => l.id === id)?.name ?? id.split("/").at(-1)!);
  const writable = (id: string) =>
    me.locations.some((r) => r.id === id.split("/")[0] && r.access === "write");
  const readonly = searching || !writable(destination);
  const filtered = items;
  const folders = items.filter((f) => f.kind === "folder");
  const files = items.filter((f) => f.kind !== "folder");
  const index = files.findIndex((f) => f.id === preview);
  const active = files[index];
  const error = (err: unknown) => setNotice({ message: describe(err) });
  useEffect(() => {
    setPage(0);
  }, [query, sort, reverse, filter, where]);
  useEffect(() => {
    if (!destination) {
      setItems([]);
      return;
    }
    const controller = new AbortController();
    const params = new URLSearchParams({
      path: destination,
      q: query.trim(),
      filter,
      sort: String(sort),
      reverse: String(reverse),
      offset: String(page * 100),
    });
    setLoading(true);
    const timer = setTimeout(
      () => {
        void api<{ items: Entry[]; total: number; pins: Entry[] }>(
          "files?" + params,
          undefined,
          controller.signal,
        )
          .then((result) => {
            if (controller.signal.aborted) return;
            setItems(result.items.map(prepare));
            setTotal(result.total);
            setPins(result.pins);
            if (!result.items.length && page > 0) setPage(page - 1);
          })
          .catch((e) => {
            if (!controller.signal.aborted) {
              setItems([]);
              error(e);
            }
          })
          .finally(() => {
            if (!controller.signal.aborted) setLoading(false);
          });
      },
      searching ? 220 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [destination, query, filter, sort, reverse, page, serial, searching]);
  function go(id: string, push = true) {
    if (push && where !== id)
      history.pushState({ where: id }, "", location.pathname);
    setWhere(id);
    setPreview("");
    setFilter("all");
    setQuery("");
    setDrawer(false);
    setItems([]);
    setPage(0);
    reload();
    main.current?.scrollTo(0, 0);
  }
  function open(item: Entry) {
    if (item.trash) {
      setPrompt({ mode: "info", item });
      return;
    }
    if (item.kind === "folder") go(item.id);
    else {
      setQuick(false);
      setPreview(item.id);
    }
  }
  async function mutate(action: string, path: string, dest = "") {
    if (action === "delete") await ceremony("verify", me.name);
    const result = await api<{ id: string }>("files", { action, path, dest });
    reload();
    return result;
  }
  async function patch(id: string, change: Partial<Entry>) {
    try {
      if (change.trash === false) {
        await mutate("restore", id);
        return;
      }
      const item = items.find((f) => f.id === id);
      await api("marks", {
        path: id,
        starred: change.starred ?? !!item?.starred,
        pinned: change.pinned ?? !!item?.pinned,
      });
      reload();
    } catch (e) {
      error(e);
    }
  }
  function remove(item: Entry) {
    void mutate("trash", item.id)
      .then((result) =>
        setNotice({
          message: "Moved to trash",
          undo: () => void mutate("restore", result.id).catch(error),
        }),
      )
      .catch(error);
  }
  function accept(name: string) {
    if (!prompt) return;
    const { mode, item } = prompt;
    setPrompt(undefined);
    if (mode === "new")
      void mutate("mkdir", destination + "/" + name).catch(error);
    if (mode === "rename" && item)
      void mutate("move", item.id, item.parent + "/" + name).catch(error);
    if (mode === "delete" && item) void mutate("delete", item.id).catch(error);
  }
  function addFiles(files: FileList | null) {
    if (!readonly && files)
      void transfers.start(Array.from(files), destination);
  }
  useLayoutEffect(() => {
    const value = dark ? "dark" : "light";
    document.documentElement.dataset.theme = value;
    document
      .querySelector("meta[name=theme-color]")
      ?.setAttribute(
        "content",
        getComputedStyle(document.documentElement)
          .getPropertyValue("--canvas")
          .trim(),
      );
    try {
      localStorage.setItem("pantry.theme", value);
    } catch {
      /* The tab can still use the selected theme when storage is disabled. */
    }
  }, [dark]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(undefined), 4000);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;

      if (
        (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) ||
        (e.key === "/" && document.activeElement !== search.current)
      ) {
        e.preventDefault();
        search.current?.focus();
        search.current?.select();
      }
      if (e.key === "Escape") {
        setQuery("");
        search.current?.blur();
      }
    }
    function back() {
      go(history.state?.where || "home", false);
    }
    window.addEventListener("popstate", back);
    window.addEventListener("keydown", keys);
    return () => {
      window.removeEventListener("popstate", back);
      window.removeEventListener("keydown", keys);
    };
  });
  const sidebarProps = {
    go,
    where: searching ? "" : where,
    pins,
    me,
    transfers: () => {
      setDrawer(false);
      transfers.show();
    },
    dark,
    theme: () => setDark(!dark),
    settings: () => {
      setAbout(true);
      setDrawer(false);
    },
  };
  function card(item: Entry) {
    const folder = item.kind === "folder";
    const size = folder ? "Folder" : formatSize(item.size);
    const source = searching || ["starred", "trash", "recent"].includes(where);
    return (
      <article className={folder ? "folder-card" : "file-card"} key={item.id}>
        <button
          className="entry"
          aria-keyshortcuts={folder ? undefined : "Space"}
          onKeyDown={(e) => {
            if (e.key === " " && !folder && !item.trash) {
              e.preventDefault();
              setQuick(true);
              setPreview(item.id);
            }
          }}
          onClick={() => open(item)}
          aria-label={"Open " + item.name}
        >
          {folder ? (
            <FolderArt
              id={list ? undefined : item.name.toLowerCase()}
              color={item.color}
            />
          ) : list ? (
            <FileIcon kind={item.kind} size={21} />
          ) : (
            <Thumbnail item={item} />
          )}
          <span className="info">
            <span className="min-w-0 grow">
              <span className="filename flex items-center gap-1.5">
                <span title={item.name} className="truncate">
                  {item.name}
                </span>
                {item.starred && <Starred />}
              </span>
              <span className="sub truncate">
                {list ? (
                  size
                ) : (
                  <>
                    {size}
                    {(!folder || source) && (
                      <>
                        <b>·</b>
                        {source ? label(item.parent) : date(item.time)}
                      </>
                    )}
                  </>
                )}
              </span>
            </span>
          </span>
          {list && (
            <>
              <span className="col-kind">{kinds[item.kind]}</span>
              <span className="col-time">{date(item.time)}</span>
              <span className="col-size">{size}</span>
            </>
          )}
        </button>
        <FileActions
          entry={item}
          open={() => open(item)}
          patch={(change) => patch(item.id, change)}
          prompt={setPrompt}
          remove={remove}
          readOnly={!writable(item.parent)}
          transfer={(mode) => setTarget({ mode, item })}
        />
      </article>
    );
  }
  const tools = (
    <div className="switches flex items-center gap-2">
      {" "}
      {filter !== "all" && (
        <button className="filter" onClick={() => setFilter("all")}>
          {kinds[filter]}
          <Close width={13} height={13} />
        </button>
      )}
      <Popup
        button={
          <button
            className={"tool " + (filter === "all" ? "" : "selected")}
            aria-label="Filter by file type"
            title="Filter by type"
          >
            <SlidersHorizontal width={17} height={17} />
          </button>
        }
      >
        <Choice onClick={() => setFilter("all")} checked={filter === "all"}>
          All types
        </Choice>
        <Divider />
        {Object.entries(kinds).map(([k, v]) => (
          <Choice
            key={k}
            checked={k === filter}
            onClick={() => setFilter(k as Kind)}
          >
            {v}
          </Choice>
        ))}
      </Popup>
      <Popup
        button={
          <button
            className="tool sort"
            aria-label="Sort files"
            title="Sort files"
          >
            {reverse ? (
              <ArrowUpNarrowWide width={17} height={17} />
            ) : (
              <ArrowDownWideNarrow width={17} height={17} />
            )}
            <span>{sortLabels[sort]}</span>
            <ChevronDown width={14} height={14} />
          </button>
        }
      >
        {sortLabels.map((s, i) => (
          <Choice
            key={s}
            checked={sort === i}
            onClick={() => {
              setSort(i);
              setReverse(false);
            }}
          >
            {s}
          </Choice>
        ))}
        <Divider />
        <Choice onClick={() => setReverse(false)} checked={!reverse}>
          {["Newest first", "A to Z", "Largest first"][sort]}
        </Choice>
        <Choice onClick={() => setReverse(true)} checked={reverse}>
          {["Oldest first", "Z to A", "Smallest first"][sort]}
        </Choice>
      </Popup>
      <div className="views flex">
        <button
          aria-label="Grid view"
          title="Grid view"
          className="tool"
          aria-pressed={!list}
          onClick={() => setList(false)}
        >
          <Grid2x22 width={17} height={17} />
        </button>
        <button
          aria-label="List view"
          title="List view"
          className="tool"
          aria-pressed={list}
          onClick={() => setList(true)}
        >
          <Bulletlist width={19} height={19} />
        </button>
      </div>
    </div>
  );
  return (
    <div
      className="app flex"
      onDragOver={(e) => e.preventDefault()}
      onDragEnter={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          depth.current++;
          setDrag(true);
        }
      }}
      onDragLeave={() => {
        if (--depth.current <= 0) {
          depth.current = 0;
          setDrag(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        depth.current = 0;
        setDrag(false);
        addFiles(e.dataTransfer.files);
      }}
    >
      <div className="sidebar-slot">
        <Sidebar {...sidebarProps} />
      </div>
      {drawer && (
        <Dialog.Root open onOpenChange={setDrawer}>
          <Dialog.Portal>
            <Dialog.Overlay className="veil" />
            <Dialog.Content className="drawer" aria-describedby={undefined}>
              <Dialog.Title className="sr-only">Navigation</Dialog.Title>
              <Sidebar {...sidebarProps} close={() => setDrawer(false)} />
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
      <div className="workspace min-w-0 flex flex-col grow">
        <header className="top flex items-center">
          <button
            className="tool nav-toggle"
            onClick={() => setDrawer(true)}
            aria-label="Navigation"
          >
            <Menu width={22} height={22} />
          </button>
          <div className="location min-w-0">
            {path.length > 1 && !searching && (
              <div className="crumbs flex items-center gap-2 muted text-sm">
                {path.slice(0, -1).map((id) => (
                  <span key={id} className="flex items-center gap-2">
                    <button onClick={() => go(id)}>{label(id)}</button>
                    <ChevronRight width={14} height={14} />
                  </span>
                ))}
              </div>
            )}
            <h1 className="truncate">
              {searching ? "Search results" : label(where)}
            </h1>
          </div>
          <label className="search flex items-center gap-2.5 min-w-0">
            <Search width={18} height={18} />
            <input
              ref={search}
              type="text"
              className="min-w-0 grow"
              placeholder="Search files"
              aria-label="Search files and folders"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                main.current?.scrollTo(0, 0);
              }}
            />
            {query ? (
              <button aria-label="Clear search" onClick={() => setQuery("")}>
                <Close width={16} height={16} />
              </button>
            ) : (
              <kbd>Ctrl K</kbd>
            )}
          </label>
          <div className="flex items-center gap-3 actions">
            {!readonly && where !== "trash" ? (
              <>
                <button
                  className="secondary"
                  aria-label="New folder"
                  onClick={() => setPrompt({ mode: "new" })}
                >
                  <FolderPlus width={18} height={18} />
                  <span>New folder</span>
                </button>
                <button
                  className="primary"
                  aria-label="Upload"
                  title="Upload files"
                  onClick={() => input.current?.click()}
                >
                  <Upload width={18} height={18} />
                  <span>Upload</span>
                </button>
                <input
                  type="file"
                  className="hidden"
                  multiple
                  ref={input}
                  onChange={(e) => {
                    addFiles(e.target.files);
                    e.target.value = "";
                  }}
                />
              </>
            ) : readonly ? (
              <span className="muted text-sm flex gap-2 items-center">
                <Lock width={15} height={15} />
                Read only
              </span>
            ) : null}
          </div>
        </header>
        {transfers.progress && (
          <button className="upload-progress" onClick={transfers.show}>
            {transfers.progress}
          </button>
        )}
        <main className="browse grow overflow-y-auto" ref={main}>
          {(list || !filtered.length) && (
            <div className="collection-label">
              <span className="muted">
                {filtered.length} {filtered.length === 1 ? "item" : "items"}
              </span>
              {tools}
            </div>
          )}
          {loading && !filtered.length ? (
            <p className="muted">Opening…</p>
          ) : !destination ? (
            <p>No locations assigned. Ask an administrator for access.</p>
          ) : !filtered.length ? (
            <div className="empty flex flex-col gap-3 items-center justify-center">
              <Search width={34} height={34} />
              <h2>
                {searching || filter !== "all"
                  ? "No matches"
                  : where === "trash"
                    ? "Trash is empty"
                    : where === "starred"
                      ? "No starred items"
                      : "This folder is empty"}
              </h2>
              {searching || filter !== "all" ? (
                <button
                  onClick={() => {
                    setQuery("");
                    setFilter("all");
                  }}
                  className="secondary"
                >
                  Clear search and filters
                </button>
              ) : !readonly ? (
                <button
                  className="secondary"
                  onClick={() => input.current?.click()}
                >
                  Upload files
                </button>
              ) : null}
            </div>
          ) : list ? (
            <section className="list">
              <div className="columns">
                <span>Name</span>
                <span className="col-kind">Type</span>
                <span className="col-time">Date modified</span>
                <span className="col-size">Size</span>
              </div>
              {[...folders, ...files].map(card)}
            </section>
          ) : (
            <>
              {folders.length > 0 && (
                <Group
                  key={where + "-folders"}
                  title="Folders"
                  tools={!files.length ? tools : undefined}
                  count={folders.length}
                >
                  <div className="cards shelf">{folders.map(card)}</div>
                </Group>
              )}
              {files.length > 0 && (
                <Group
                  key={where + "-files"}
                  title="Files"
                  tools={tools}
                  count={files.length}
                >
                  <div className="cards">{files.map(card)}</div>
                </Group>
              )}
            </>
          )}
          {total > 100 && (
            <div className="pager">
              <button
                className="secondary"
                disabled={!page}
                onClick={() => setPage(page - 1)}
              >
                Previous
              </button>
              {page * 100 + 1}–{Math.min(total, page * 100 + 100)} of {total}
              <button
                className="secondary"
                disabled={page * 100 + 100 >= total}
                onClick={() => {
                  setPage(page + 1);
                  main.current?.scrollTo(0, 0);
                }}
              >
                Next
              </button>
            </div>
          )}
        </main>
      </div>
      {prompt && (
        <EntryPrompt
          state={prompt}
          close={() => setPrompt(undefined)}
          accept={accept}
          parent={label(prompt.item?.parent || destination)}
          conflict={(name) =>
            items.some(
              (f) =>
                f.name === name &&
                !f.trash &&
                f.id !== prompt.item?.id &&
                f.parent === (prompt.item?.parent ?? destination),
            )
          }
        />
      )}
      {active && (
        <Preview
          quick={quick}
          inspect={() => setQuick(false)}
          item={active}
          dark={dark}
          toggleTheme={sidebarProps.theme}
          onClose={() => setPreview("")}
          toggleStar={() => patch(active.id, { starred: !active.starred })}
          change={(dir) =>
            setPreview(files[(index + dir + files.length) % files.length].id)
          }
          index={index}
          total={files.length}
        />
      )}
      {about && (
        <Account me={me} refresh={refresh} close={() => setAbout(false)} />
      )}
      {transfers.panel}
      {target && (
        <ChooseDestination
          me={me}
          job={target}
          close={() => setTarget(undefined)}
          submit={(dest) => {
            setTarget(undefined);
            void (
              target.mode === "move"
                ? mutate("move", target.item.id, dest)
                : transfers.copy(target.item.id, dest)
            ).catch(error);
          }}
        />
      )}
      {notice && !active && (
        <div className="toast flex items-center gap-3" role="status">
          <Check width={18} height={18} />
          {notice.message}
          {notice.undo && (
            <button
              className="font-semibold underline"
              onClick={() => {
                notice.undo?.();
                setNotice(undefined);
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
      {drag && (
        <div className="drop">
          <Upload width={42} height={42} />
          {readonly || where === "trash"
            ? "Uploads unavailable here"
            : "Add to " + label(destination)}
        </div>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <Gate>
    {(me, refresh) => <App key={me.sid} me={me} refresh={refresh} />}
  </Gate>,
);
