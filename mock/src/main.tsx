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
  classify,
  date,
  formatSize,
  kinds,
  samples,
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
  Modal,
  Popup,
  Sidebar,
  type PromptState,
} from "./controls";
import { FolderArt, Starred } from "./art";
import { FileIcon, Preview, Thumbnail } from "./preview";

const sortLabels = ["Date modified", "Name", "Size"] as const;
function App() {
  const [items, setItems] = useState(samples);
  const [where, setWhere] = useState(() => {
    const hash = location.hash.slice(1);
    return Object.hasOwn(sections, hash) ||
      samples.some((f) => f.id === hash && f.kind === "folder")
      ? hash
      : "home";
  });
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Kind | "all">("all");
  const [sort, setSort] = useState(0);
  const [reverse, setReverse] = useState(false);
  const [list, setList] = useState(false);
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
  const byID = new Map(items.map((item) => [item.id, item]));
  const ancestors = (id: string) => {
    const path = [id];
    while (byID.has(path[0])) path.unshift(byID.get(path[0])!.parent);
    return path;
  };
  const label = (id: string) =>
    sections[id] ?? byID.get(id)?.name ?? "My files";
  const visible = (item: Entry) =>
    !ancestors(item.parent).some((id) => byID.get(id)?.trash);
  const path = ancestors(where);
  const readonly = path[0] === "backups";
  const searching = !!query.trim();
  const destination =
    ["recent", "starred", "trash"].includes(where) || searching
      ? "home"
      : where;
  const show = (item: Entry) => {
    if (!visible(item)) return false;
    if (searching)
      return (
        !item.trash &&
        item.name.toLowerCase().includes(query.trim().toLowerCase())
      );
    if (where === "trash") return item.trash;
    if (item.trash) return false;
    if (where === "starred") return item.starred;
    if (where === "recent") return item.kind !== "folder";
    return item.parent === where;
  };
  const filtered = items
    .filter((item) => show(item) && (filter === "all" || item.kind === filter))
    .sort((a, b) => {
      const val =
        sort === 0
          ? b.time - a.time
          : sort === 1
            ? a.name.localeCompare(b.name, undefined, { numeric: true })
            : b.size - a.size;
      return reverse ? -val : val;
    });
  const folders = filtered.filter((item) => item.kind === "folder");
  const files = filtered.filter((item) => item.kind !== "folder");
  const index = files.findIndex((item) => item.id === preview);
  const active = files[index];
  const patch = (id: string, change: Partial<Entry>) =>
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...change } : item)),
    );
  function go(id: string, push = true) {
    if (push && id !== where) history.pushState({ where: id }, "", "#" + id);
    setWhere(id);
    setPreview("");
    setFilter("all");
    setQuery("");
    setDrawer(false);
    main.current?.scrollTo(0, 0);
  }
  function open(item: Entry) {
    if (item.trash && item.kind === "folder") {
      setPrompt({ mode: "info", item });
      return;
    }
    if (item.kind === "folder") go(item.id);
    else {
      setQuick(false);
      setPreview(item.id);
    }
  }
  function remove(item: Entry) {
    patch(item.id, { trash: true });
    setNotice({
      message: "Moved to trash",
      undo: () => patch(item.id, { trash: false }),
    });
  }
  function accept(name: string) {
    const item = prompt?.item;
    if (prompt?.mode === "new") {
      const id = crypto.randomUUID();
      setItems((prev) => [
        {
          id,
          name,
          parent: destination,
          kind: "folder",
          time: Date.now(),
          size: 0,
          color: "blue",
        },
        ...prev,
      ]);
      go(destination);
      setNotice({ message: "Folder created" });
    } else if (prompt?.mode === "rename" && item) patch(item.id, { name });
    else if (prompt?.mode === "delete" && item) {
      const removed = items.filter((f) => ancestors(f.id).includes(item.id));
      for (const entry of removed)
        if (entry.src?.startsWith("blob:")) URL.revokeObjectURL(entry.src);
      setItems(items.filter((f) => !removed.includes(f)));
      setNotice({ message: "Deleted from preview" });
    }
    setPrompt(undefined);
  }
  function addFiles(fileList: FileList | null) {
    if (!fileList?.length || readonly || where === "trash") return;
    const used = new Set(
      items
        .filter((f) => f.parent === destination && !f.trash)
        .map((f) => f.name),
    );
    const added = Array.from(fileList).map((file) => {
      let name = file.name,
        i = 1;
      while (used.has(name)) name = "(" + i++ + ") " + file.name;
      used.add(name);
      return {
        id: crypto.randomUUID(),
        name,
        parent: destination,
        time: Date.now(),
        file,
        size: file.size,
        kind: classify(file),
        src: URL.createObjectURL(file),
      };
    });
    setItems((prev) => [...added, ...prev]);
    go(destination);
    setNotice({
      message:
        added.length +
        " file" +
        (added.length > 1 ? "s" : "") +
        " added locally until reload",
    });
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
      const id = location.hash.slice(1);
      go(
        Object.hasOwn(sections, id) ||
          (byID.get(id)?.kind === "folder" && !byID.get(id)?.trash)
          ? id
          : "home",
        false,
      );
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
    pins: items.filter((f) => f.pinned && !f.trash && visible(f)),
    dark,
    theme: () => setDark(!dark),
    settings: () => {
      setAbout(true);
      setDrawer(false);
    },
  };
  function card(item: Entry) {
    const folder = item.kind === "folder";
    const count = items.filter((f) => f.parent === item.id && !f.trash).length;
    const size = folder
      ? count + (count === 1 ? " item" : " items")
      : formatSize(item.size);
    const source = searching || ["starred", "trash", "recent"].includes(where);
    return (
      <article className={folder ? "folder-card" : "file-card"} key={item.id}>
        <button
          className="entry"
          aria-keyshortcuts={folder ? undefined : "Space"}
          onKeyDown={(e) => {
            if (e.key === " " && !folder) {
              e.preventDefault();
              setQuick(true);
              setPreview(item.id);
            }
          }}
          onClick={() => open(item)}
          aria-label={"Open " + item.name}
        >
          {folder ? (
            <FolderArt id={list ? undefined : item.id} color={item.color} />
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
          readOnly={ancestors(item.parent)[0] === "backups"}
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
                  title="Add local files until reload"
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
        <main className="browse grow overflow-y-auto" ref={main}>
          {(list || !filtered.length) && (
            <div className="collection-label">
              <span className="muted">
                {filtered.length} {filtered.length === 1 ? "item" : "items"}
              </span>
              {tools}
            </div>
          )}
          {!filtered.length ? (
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
              ) : destination === where && !readonly ? (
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
        <Modal title="Pantry preview" close={() => setAbout(false)}>
          <p className="leading-relaxed">
            This local demo uses sample files. Uploads stay in this browser tab.
            Reloading resets changes.
          </p>
          <p className="mt-4 muted">
            Press Ctrl K to search. Press Space on a file to see its details.
            Use the arrow keys to browse previews and Escape to close.
          </p>
        </Modal>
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
            : "Add to " + label(destination) + " until reload"}
        </div>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
