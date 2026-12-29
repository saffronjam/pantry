import { useItemDrag } from "./drag";
import * as Context from "@radix-ui/react-context-menu";
import { useSelection, droppedTree, fileTree } from "./selection";
import type { DragEvent } from "react";
import { currentRoute, routePath } from "./routes";
import { useDelayed } from "./loading";
import { Gate, Account, ConsoleRegistration } from "./account";
import {
  api,
  base,
  ceremony,
  describe,
  homeLocation,
  signOut,
  type Me,
} from "./api";
import { useTransfers } from "./transfers";
import { ServerSettings } from "./server-settings";
import { ChooseDestination, type Destination } from "./destination";
import { Permissions } from "./permissions";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import * as Dialog from "@radix-ui/react-dialog";
import {
  ArrowDown,
  ArrowDownWideNarrow,
  ArrowUp,
  ArrowUpNarrowWide,
  Bulletlist,
  Check,
  ChevronDown,
  ChevronRight,
  Close,
  Download,
  FolderPlus,
  Copy,
  Folder,
  Trash,
  Undo,
  Grid2x22,
  Lock,
  Menu,
  Search,
  SlidersHorizontal,
  SortVertical,
  Upload,
  WarningDiamond,
} from "pixelarticons/react";
import {
  prepare,
  date,
  download,
  downloadFrom,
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
  FolderActions,
  StorageSummary,
  Group,
  Popup,
  Sidebar,
  type PromptState,
} from "./controls";
import { FolderArt, Starred } from "./art";
import { FileIcon, Preview, Thumbnail } from "./preview";

const sorts = {
  time: {
    id: 0,
    label: "Date modified",
    descending: true,
    first: "Newest first",
    reverse: "Oldest first",
  },
  name: {
    id: 1,
    label: "Name",
    descending: false,
    first: "A to Z",
    reverse: "Z to A",
  },
  size: {
    id: 2,
    label: "Size",
    descending: true,
    first: "Largest first",
    reverse: "Smallest first",
  },
  kind: {
    id: 3,
    label: "Type",
    descending: false,
    first: "A to Z",
    reverse: "Z to A",
  },
};
type Sort = (typeof sorts)[keyof typeof sorts];
type Listing = {
  items: Entry[];
  total: number;
  folders: number;
  pins: Entry[];
};
type Snapshot = Listing & {
  where: string;
  path: string;
  page: number;
  problem?: string;
};
function App({ me, refresh }: { me: Me; refresh: () => void }) {
  const [route, setRoute] = useState(currentRoute);
  const [listing, setListing] = useState<Snapshot>();
  const showTransfers = route === "@transfers";
  const where = showTransfers ? route : (listing?.where ?? route);
  const items = listing?.items ?? [];
  const pins = listing?.pins ?? [];
  const total = listing?.total ?? 0;
  const [target, setTarget] = useState<Destination>();
  const [page, setPage] = useState(0);
  const [serial, update] = useState(0);
  const [pending, setPending] = useState<AbortController>();
  const slow = useDelayed(pending);
  const [downloads] = useState(() => new AbortController());
  useEffect(() => () => downloads.abort(), [downloads]);
  const [preparing, setPreparing] = useState(0);
  const slowZip = useDelayed(preparing ? true : undefined);
  const reload = () => update((s) => s + 1);
  const [notice, setNotice] = useState<{
    message: string;
    failed?: boolean;
    undo?: () => void;
  }>();
  const notify = useCallback(
    (message: string, failed?: boolean) => setNotice({ message, failed }),
    [],
  );
  const [settings, setSettings] = useState<"account" | "server">();
  const transfers = useTransfers(
    showTransfers,
    me,
    settings === "server",
    reload,
    notify,
  );
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Kind | "all">("all");
  const [sort, setSort] = useState<Sort>(sorts.time);
  const [reverse, setReverse] = useState(false);
  const descending = sort.descending !== reverse;
  const [list, setList] = useState(
    () => localStorage.getItem("pantry.list") === "true",
  );
  useEffect(() => localStorage.setItem("pantry.list", String(list)), [list]);
  const [dark, setDark] = useState(
    () => document.documentElement.dataset.theme === "dark",
  );
  const [drawer, setDrawer] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [quick, setQuick] = useState<boolean>(() => !!history.state?.quick);
  const [preview, setPreview] = useState<string>(
    () => history.state?.preview ?? "",
  );
  function showPreview(id: string, quickLook = false) {
    const state = { preview: id, quick: quickLook };
    if (history.state?.preview) history.replaceState(state, "");
    else history.pushState(state, "");
    setQuick(quickLook);
    setPreview(id);
  }
  const [dropTarget, setDropTarget] = useState<{
    id: string;
    direct: boolean;
  }>();
  const [storageOpen, setStorageOpen] = useState(false);
  const folderInput = useRef<HTMLInputElement>(null);
  const [prompt, setPrompt] = useState<PromptState>();
  const input = useRef<HTMLInputElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const main = useRef<HTMLDivElement>(null);

  const searching = !!query.trim();
  const home = homeLocation(me)?.id ?? "";
  const destination = route === "home" ? home : route;
  const switching =
    route !== where || (!!listing && route === "home" && listing.path !== home);
  const path = where.split("/").map((_, i, a) => a.slice(0, i + 1).join("/"));
  const label = (id: string) =>
    id === home
      ? sections.home
      : Object.hasOwn(sections, id)
        ? sections[id]
        : (me.locations.find((l) => l.id === id)?.name ??
          id.split("/").at(-1)!);
  const writable = (id: string) =>
    me.locations.some((r) => r.id === id.split("/")[0] && r.access === "write");
  const showActions = !searching && writable(where === "home" ? home : where);
  const readonly = switching || !showActions;
  const filtered = items;
  const folders = items.filter((f) => f.kind === "folder");
  const files = items.filter((f) => f.kind !== "folder");
  const selection = useSelection([...folders, ...files], main);
  const { selected } = selection;
  const singleFile =
    selected.length === 1 && selected[0].kind !== "folder"
      ? selected[0]
      : undefined;
  const canEdit = selected.every((f) => writable(f.parent));
  const canEditPermissions =
    canEdit &&
    selected.every(
      (f) =>
        !f.trash && (f.kind === "folder") === (selected[0].kind === "folder"),
    );
  function editPermissions() {
    setNotice(undefined);
    setPrompt({ mode: "permissions", items: selected });
  }
  const index = files.findIndex((f) => f.id === preview);
  const active = files[index];
  const error = (err: unknown) =>
    setNotice({ message: describe(err), failed: true });
  useEffect(() => {
    setPage(0);
  }, [query, sort, reverse, filter, route]);
  useEffect(() => {
    if (!destination || showTransfers) {
      setListing(
        (previous) =>
          previous && {
            ...previous,
            where: route,
            path: destination,
            page: 0,
            items: [],
            total: 0,
            folders: 0,
            problem: undefined,
          },
      );
      setPending(undefined);
      return;
    }
    const controller = new AbortController();
    const params = new URLSearchParams({
      path: destination,
      q: query.trim(),
      filter,
      sort: String(sort.id),
      reverse: String(reverse),
      offset: String(page * 100),
    });
    setPending(controller);
    async function load() {
      try {
        const result = await api<Listing>(
          "files?" + params,
          undefined,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        if (!result.items.length && page > 0) {
          setPage(Math.max(0, Math.ceil(result.total / 100) - 1));
          return;
        }
        setListing({
          ...result,
          where: route,
          path: destination,
          page,
          items: result.items.map(prepare),
        });
      } catch (e) {
        if (!controller.signal.aborted)
          setListing({
            where: route,
            path: destination,
            page: 0,
            items: [],
            total: 0,
            folders: 0,
            pins: [],
            problem: describe(e),
          });
      } finally {
        if (!controller.signal.aborted) setPending(undefined);
      }
    }
    const timer = searching ? setTimeout(load, 220) : undefined;
    if (!searching) void load();
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    destination,
    route,
    query,
    filter,
    sort,
    reverse,
    page,
    serial,
    searching,
    showTransfers,
  ]);
  function go(id: string, push = true) {
    if (id === home) id = "home";
    if (push && route !== id) history.pushState(null, "", routePath(id));
    selection.clear();
    setPrompt(undefined);
    setRoute(id);
    setPreview("");
    setFilter("all");
    setQuery("");
    setDrawer(false);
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
    else showPreview(item.id);
  }
  async function mutate(action: string, path: string, dest = "") {
    if (action === "delete") await ceremony({ kind: "verify" });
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
  function accept(name: string) {
    if (!prompt) return;
    const { mode, item } = prompt;
    setPrompt(undefined);
    if (mode === "new")
      void mutate("mkdir", destination + "/" + name).catch(error);
    if (mode === "rename" && item)
      void mutate("move", item.id, item.parent + "/" + name).catch(error);
    if (mode === "trash") void batch(prompt.items, "trash");
    if (mode === "delete" && item) void mutate("delete", item.id).catch(error);
  }
  function addFiles(files: FileList | null) {
    if (!readonly && files)
      void transfers.start(fileTree(Array.from(files)), destination);
  }
  async function downloadZip(group: Entry[]) {
    setPreparing((count) => count + 1);
    try {
      const { id } = await api<{ id: string }>(
        "archives",
        group.map(({ id, version }) => ({ path: id, version })),
        downloads.signal,
      );
      if (!downloads.signal.aborted) {
        const offset = -new Date().getTimezoneOffset();
        downloadFrom(base + "archives/" + id + "?offset_minutes=" + offset);
      }
    } catch (e) {
      if (!downloads.signal.aborted) error(e);
    } finally {
      setPreparing((count) => count - 1);
    }
  }
  async function batch(
    group: Entry[],
    action: "move" | "copy" | "trash" | "restore",
    folder = "",
  ) {
    const completed: string[] = [];
    const failures: string[] = [];
    // A selected parent already carries its children in search results.
    const top = group.filter(
      (item) => !group.some((other) => item.id.startsWith(other.id + "/")),
    );
    for (const item of top) {
      const dest = folder + "/" + item.name;
      if (action === "move" && dest === item.id) continue;
      try {
        if (action === "copy") {
          await transfers.copy(item.id, dest);
          completed.push(item.id);
        } else {
          const reply = await api<{ id?: string }>("files", {
            action,
            path: item.id,
            dest,
          });
          completed.push(reply.id ?? item.id);
        }
      } catch (e) {
        failures.push(item.name + " · " + describe(e));
      }
    }
    selection.clear();
    reload();
    if (failures.length)
      setNotice({
        message: failures.length + " failed · " + failures[0],
        failed: true,
      });
    else if (action === "trash")
      setNotice({
        message:
          completed.length === 1
            ? "Moved to trash"
            : "Moved " + completed.length + " to trash",
        undo: () =>
          void batch(
            completed.map((id, i) => ({ ...top[i], id })),
            "restore",
          ),
      });
    else if (action === "copy")
      setNotice({ message: "Copy queued in Transfers" });
    else if (completed.length)
      setNotice({
        message:
          action === "move"
            ? "Moved " + completed.length + " items"
            : "Restored " + completed.length + " items",
      });
  }
  const { begin, dragging } = useItemDrag(writable, batch);
  function uploadTarget(e: DragEvent) {
    if (!e.dataTransfer.types.includes("Files")) return;
    const target = e.target as HTMLElement;
    const folder = target.closest<HTMLElement>("[data-folder]")?.dataset.folder;
    if (!folder && target.closest(".sidebar")) return;
    const dest = folder ?? (readonly ? "" : destination);
    return writable(dest) ? { id: dest, direct: !!folder } : undefined;
  }
  function onDragOver(e: DragEvent) {
    e.preventDefault();
    const dest = uploadTarget(e);
    e.dataTransfer.dropEffect = dest ? "copy" : "none";
    setDropTarget((prev) =>
      prev?.id === dest?.id && prev?.direct === dest?.direct ? prev : dest,
    );
  }
  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDropTarget(undefined);
    const dest = uploadTarget(e);
    if (dest)
      void droppedTree(e.dataTransfer)
        .then((tree) => transfers.start(tree, dest.id))
        .catch(error);
  }
  function actions(item: Entry, context = false) {
    const multi = selected.length > 1 && selected.includes(item);
    const choose = (mode: "copy" | "move") =>
      setTarget({ item, mode, group: multi ? selected : undefined });
    const sameRoot = selected.every(
      (f) => f.parent.split("/")[0] === item.parent.split("/")[0],
    );
    return (
      <FileActions
        entry={item}
        context={context}
        open={() => open(item)}
        downloadZip={() => void downloadZip([item])}
        patch={(change) => patch(item.id, change)}
        prompt={(state) => {
          if (state.mode === "permissions") setNotice(undefined);
          setPrompt(state);
        }}
        readOnly={!writable(item.parent)}
        transfer={choose}
        batch={
          multi ? (
            <>
              <div className="menu-caption">{selected.length} selected</div>
              {!item.trash && (
                <>
                  <Choice
                    context={context}
                    onClick={() => void downloadZip(selected)}
                  >
                    <Download />
                    Download ZIP
                  </Choice>
                  <Choice context={context} onClick={() => choose("copy")}>
                    <Copy />
                    Copy to…
                  </Choice>
                  {sameRoot && canEdit && (
                    <Choice context={context} onClick={() => choose("move")}>
                      <Folder />
                      Move to…
                    </Choice>
                  )}
                  {canEditPermissions && (
                    <Choice context={context} onClick={editPermissions}>
                      <Lock />
                      Edit permissions
                    </Choice>
                  )}
                </>
              )}
              {canEdit &&
                (item.trash ? (
                  <Choice
                    context={context}
                    onClick={() => void batch(selected, "restore")}
                  >
                    <Undo />
                    Restore
                  </Choice>
                ) : (
                  <Choice
                    context={context}
                    danger
                    onClick={() =>
                      setPrompt({ mode: "trash", items: selected })
                    }
                  >
                    <Trash />
                    Move to trash
                  </Choice>
                ))}
            </>
          ) : undefined
        }
      />
    );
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
      if (
        e.defaultPrevented ||
        document.querySelector('[role="dialog"], [role="menu"]')
      )
        return;

      if (
        !showTransfers &&
        ((e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) ||
          (e.key === "/" && document.activeElement !== search.current))
      ) {
        e.preventDefault();
        search.current?.focus();
        search.current?.select();
      }
      if (
        !showTransfers &&
        !(e.target as HTMLElement).closest(
          "input:not([type=checkbox]),textarea,select,[contenteditable]",
        )
      ) {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
          e.preventDefault();
          selection.all();
        }
        if (
          e.key === "Delete" &&
          selected.length &&
          canEdit &&
          where !== "trash"
        )
          setPrompt({ mode: "trash", items: selected });
      }
      if (e.key === "Escape") {
        selection.clear();
        setQuery("");
        search.current?.blur();
      }
    }
    function back(event: PopStateEvent) {
      // Preview history stays on the same listing, including its scroll and filters.
      const next = currentRoute();
      if (next !== route) go(next, false);
      setQuick(!!event.state?.quick);
      setPreview(event.state?.preview ?? "");
    }
    window.addEventListener("popstate", back);
    window.addEventListener("keydown", keys);
    return () => {
      window.removeEventListener("popstate", back);
      window.removeEventListener("keydown", keys);
    };
  });
  // On reload, paint the sidebar and the first listing together.
  if (destination && !showTransfers && !listing && !slow) return null;

  async function logout() {
    setSigningOut(true);
    try {
      await signOut();
    } catch (err) {
      setSigningOut(false);
      setDrawer(false);
      error(err);
    }
  }

  const sidebarProps = {
    go,
    where: searching ? "" : route,
    pins,
    me,
    dropTarget: dropTarget?.direct ? dropTarget.id : undefined,
    activeTransfers: transfers.active,
    storageSummary: () => {
      setDrawer(false);
      setStorageOpen(true);
      refresh();
    },
    dark,
    theme: () => setDark(!dark),
    onSignOut: signingOut ? undefined : logout,
    settings: (section: "account" | "server") => {
      setSettings(section);
      setDrawer(false);
    },
  };
  function card(item: Entry) {
    const folder = item.kind === "folder";
    const checked = selected.includes(item);
    const size = folder ? "Folder" : formatSize(item.size);
    const source = searching || ["starred", "trash", "recent"].includes(where);
    return (
      <article
        className={folder ? "folder-card" : "file-card"}
        key={item.id}
        data-entry={item.id}
        data-selected={checked || undefined}
        data-folder={folder && !item.trash ? item.id : undefined}
        data-drop={(folder && item.id === dropTarget?.id) || undefined}
        data-dragging={dragging.some((f) => f.id === item.id) || undefined}
      >
        {list && (
          <label className="list-check">
            <input
              type="checkbox"
              aria-label={"Select " + item.name}
              checked={checked}
              onChange={({ nativeEvent }) =>
                selection.toggle(
                  item,
                  nativeEvent instanceof MouseEvent && nativeEvent.shiftKey,
                )
              }
            />
          </label>
        )}
        <button
          className="entry"
          onDragStart={(e) => e.preventDefault()}
          onPointerDown={(e) => {
            if (!item.trash) begin(e, checked ? selected : [item]);
          }}
          aria-keyshortcuts={folder ? undefined : "Space"}
          onKeyDown={(e) => {
            if (e.key === " " && !folder && !item.trash) {
              e.preventDefault();
              showPreview(item.id, true);
            }
          }}
          onClick={(e) => {
            if (e.ctrlKey || e.metaKey || e.shiftKey)
              selection.toggle(item, e.shiftKey);
            else open(item);
          }}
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
            <Thumbnail key={item.version} item={item} />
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
        {actions(item)}
      </article>
    );
  }
  function sortHeader(column: Sort, className = "") {
    const active = sort === column;
    const Icon = active ? (descending ? ArrowDown : ArrowUp) : SortVertical;
    return (
      <button
        className={"column-sort " + className}
        aria-label={"Sort by " + column.label}
        aria-pressed={active}
        aria-description={
          active
            ? descending
              ? "Sorted descending"
              : "Sorted ascending"
            : undefined
        }
        title={active && !reverse ? column.reverse : column.first}
        onClick={() => {
          setSort(column);
          setReverse(active && !reverse);
        }}
      >
        {column.label}
        <Icon width={15} height={15} aria-hidden="true" />
      </button>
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
            {!descending ? (
              <ArrowUpNarrowWide width={17} height={17} />
            ) : (
              <ArrowDownWideNarrow width={17} height={17} />
            )}
            <span>{sort.label}</span>
            <ChevronDown width={14} height={14} />
          </button>
        }
      >
        {Object.values(sorts).map((column) => (
          <Choice
            key={column.id}
            checked={sort === column}
            onClick={() => {
              setSort(column);
              setReverse(false);
            }}
          >
            {column.label}
          </Choice>
        ))}
        <Divider />
        <Choice onClick={() => setReverse(false)} checked={!reverse}>
          {sort.first}
        </Choice>
        <Choice onClick={() => setReverse(true)} checked={reverse}>
          {sort.reverse}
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
      onFocusCapture={({ target }) => {
        // Chrome switches to :focus-visible even on Shift alone before a range click.
        target.toggleAttribute(
          "data-pointer-focus",
          !target.matches(":focus-visible"),
        );
      }}
      onKeyDownCapture={({ key, target }) => {
        if (key !== "Shift" && target instanceof HTMLElement)
          target.removeAttribute("data-pointer-focus");
      }}
      onDragOver={onDragOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          setDropTarget(undefined);
      }}
      onDrop={onDrop}
    >
      <input
        type="file"
        ref={(el) => {
          folderInput.current = el;
          if (el) el.webkitdirectory = true;
        }}
        className="hidden"
        onChange={(e) => {
          addFiles(e.target.files);
          e.target.value = "";
        }}
      />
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
      <div
        className="workspace min-w-0 flex flex-col grow"
        {...(!showTransfers ? selection.area : {})}
      >
        <header className="top flex items-center select-none">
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
                    <button data-folder={id} onClick={() => go(id)}>
                      {label(id)}
                    </button>
                    <ChevronRight width={14} height={14} />
                  </span>
                ))}
              </div>
            )}
            <h1 className="truncate">
              {searching ? "Search results" : label(where)}
            </h1>
          </div>
          {showTransfers ? (
            transfers.summary
          ) : (
            <>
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
                  <button
                    aria-label="Clear search"
                    onClick={() => setQuery("")}
                  >
                    <Close width={16} height={16} />
                  </button>
                ) : (
                  <kbd>Ctrl K</kbd>
                )}
              </label>
              <div
                className="flex items-center gap-3 actions"
                inert={switching}
              >
                {showActions ? (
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
                ) : where !== "trash" && !searching ? (
                  <span className="muted text-sm flex gap-2 items-center">
                    <Lock width={15} height={15} />
                    Read only
                  </span>
                ) : null}
              </div>
            </>
          )}
        </header>
        <Context.Root>
          <Context.Trigger asChild disabled={showTransfers || switching}>
            <main
              className="browse grow overflow-y-auto"
              ref={main}
              onContextMenu={showTransfers ? undefined : selection.contextMenu}
            >
              {showTransfers ? (
                transfers.panel
              ) : (
                <>
                  {slow && (
                    <div role="status" className="pending-note">
                      Opening…
                    </div>
                  )}
                  {!destination ? (
                    <p>
                      No locations assigned. Ask an administrator for access.
                    </p>
                  ) : !listing ||
                    listing.where === "@transfers" ? null : listing.problem ? (
                    <div className="empty flex flex-col gap-3 items-center justify-center">
                      <p role="alert">{listing.problem}</p>
                      <button className="secondary" onClick={reload}>
                        Try again
                      </button>
                    </div>
                  ) : (
                    <div inert={switching} aria-busy={!!pending}>
                      {(list || !filtered.length) && (
                        <div className="collection-label">
                          <span className="muted">
                            {total.toLocaleString()}{" "}
                            {total === 1 ? "item" : "items"}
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
                            <label className="list-check">
                              <input
                                type="checkbox"
                                aria-label="Select all on this page"
                                checked={selected.length === items.length}
                                ref={(input) => {
                                  if (input)
                                    input.indeterminate =
                                      selected.length > 0 &&
                                      selected.length < items.length;
                                }}
                                onChange={(e) =>
                                  e.target.checked
                                    ? selection.all()
                                    : selection.clear()
                                }
                              />
                            </label>
                            {sortHeader(sorts.name)}
                            {sortHeader(sorts.kind, "col-kind")}
                            {sortHeader(sorts.time, "col-time")}
                            {sortHeader(sorts.size, "col-size")}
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
                              count={listing.folders}
                            >
                              <div className="cards shelf">
                                {folders.map(card)}
                              </div>
                            </Group>
                          )}
                          {files.length > 0 && (
                            <Group
                              key={where + "-files"}
                              title="Files"
                              tools={tools}
                              count={total - listing.folders}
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
                            disabled={!listing.page || !!pending}
                            onClick={() => setPage(page - 1)}
                          >
                            Previous
                          </button>
                          {listing.page * 100 + 1}–
                          {Math.min(total, listing.page * 100 + 100)} of {total}
                          <button
                            className="secondary"
                            disabled={
                              listing.page * 100 + 100 >= total || !!pending
                            }
                            onClick={() => {
                              setPage(page + 1);
                              main.current?.scrollTo(0, 0);
                            }}
                          >
                            Next
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </main>
          </Context.Trigger>
          <Context.Portal>
            <Context.Content
              className="popover"
              collisionPadding={10}
              onCloseAutoFocus={(e) => {
                if (document.querySelector(".modal,.preview"))
                  e.preventDefault();
              }}
            >
              {selection.context ? (
                actions(selection.context, true)
              ) : (
                <FolderActions
                  readonly={readonly}
                  upload={() => input.current?.click()}
                  uploadFolder={() => folderInput.current?.click()}
                  create={() => setPrompt({ mode: "new" })}
                  selectAll={items.length ? selection.all : undefined}
                />
              )}
            </Context.Content>
          </Context.Portal>
        </Context.Root>
        {selection.box && <div className="marquee" style={selection.box} />}
        {selected.length > 0 &&
          !selection.box &&
          !dragging.length &&
          !showTransfers && (
            <div className="selection-bar">
              <button
                className="tool"
                aria-label="Clear selection"
                onClick={selection.clear}
              >
                <Close />
              </button>
              <span>{selected.length} selected</span>
              {where !== "trash" && (
                <button
                  className="tool"
                  aria-label="Download selection"
                  title={singleFile ? "Download" : "Download ZIP"}
                  onClick={() =>
                    singleFile
                      ? download(singleFile)
                      : void downloadZip(selected)
                  }
                >
                  <Download />
                </button>
              )}
              {where !== "trash" && (
                <button
                  className="tool"
                  aria-label="Copy selection"
                  onClick={() =>
                    setTarget({
                      item: selected[0],
                      group: selected.length > 1 ? selected : undefined,
                      mode: "copy",
                    })
                  }
                >
                  <Copy />
                </button>
              )}
              {canEditPermissions && (
                <button
                  className="tool"
                  aria-label="Edit permissions"
                  title="Edit permissions"
                  onClick={editPermissions}
                >
                  <Lock />
                </button>
              )}
              {canEdit && (
                <button
                  className="tool"
                  aria-label={
                    where === "trash"
                      ? "Restore selection"
                      : "Move selection to trash"
                  }
                  onClick={() =>
                    where === "trash"
                      ? void batch(selected, "restore")
                      : setPrompt({ mode: "trash", items: selected })
                  }
                >
                  {where === "trash" ? <Undo /> : <Trash />}
                </button>
              )}
            </div>
          )}
        {storageOpen && (
          <StorageSummary me={me} close={() => setStorageOpen(false)} />
        )}
      </div>
      {prompt?.mode === "permissions" ? (
        <Permissions
          items={prompt.items}
          close={() => setPrompt(undefined)}
          refresh={reload}
          saved={() => {
            setPrompt(undefined);
            setNotice({ message: "Permissions saved" });
          }}
        />
      ) : (
        prompt && (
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
        )
      )}
      {active && (
        <Preview
          quick={quick}
          inspect={() => showPreview(active.id)}
          item={active}
          onClose={() =>
            history.state?.preview ? history.back() : setPreview("")
          }
          toggleStar={() => patch(active.id, { starred: !active.starred })}
          change={(dir) =>
            showPreview(
              files[(index + dir + files.length) % files.length].id,
              quick,
            )
          }
          index={index}
          total={files.length}
        />
      )}
      {settings === "account" && (
        <Account
          me={me}
          refresh={refresh}
          close={() => setSettings(undefined)}
        />
      )}
      {settings === "server" && me.admin && (
        <ServerSettings
          config={transfers.config}
          save={transfers.changeConfig}
          close={() => setSettings(undefined)}
        />
      )}
      {target && (
        <ChooseDestination
          me={me}
          job={target}
          onCreate={reload}
          close={() => setTarget(undefined)}
          submit={(dest) => {
            setTarget(undefined);
            if (target.group) {
              void batch(target.group, target.mode, dest);
              return;
            }
            void (
              target.mode === "move"
                ? mutate("move", target.item.id, dest)
                : transfers
                    .copy(target.item.id, dest)
                    .then(() => go("@transfers"))
            ).catch(error);
          }}
        />
      )}
      {!active && (
        <div
          className="notices"
          data-lifted={selected.length > 0 || undefined}
          hidden={!!dropTarget}
        >
          {notice && (
            <div
              className="toast flex items-center gap-3"
              role={notice.failed ? "alert" : "status"}
            >
              {notice.failed ? (
                <WarningDiamond width={18} height={18} />
              ) : (
                <Check width={18} height={18} />
              )}
              <span
                className={notice.failed ? "wrap-anywhere" : "truncate"}
                title={notice.message}
              >
                {notice.message}
              </span>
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
          {slowZip && (
            <div className="toast" role="status">
              Preparing ZIP…
            </div>
          )}
          {transfers.toast}
        </div>
      )}
      {dropTarget && (
        <div className="drop-tip" role="status">
          <div className="drop-prompt">
            <Upload width={32} height={32} />
            <div className="min-w-0">
              <strong>Drop here to upload</strong>
              <div className="flex items-center gap-1.5 muted">
                <Folder width={15} height={15} />
                <span className="truncate">{label(dropTarget.id)}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
// Decode the embedded fonts during the session check to avoid a fallback-font frame.
void Promise.allSettled([
  document.fonts.load("14px Geist"),
  document.fonts.load("24px Pixelify"),
]);
createRoot(document.getElementById("root")!).render(
  location.pathname === "/setup" && location.hash.startsWith("#passkey=") ? (
    <ConsoleRegistration />
  ) : (
    <Gate>
      {(me, refresh) => <App key={me.sid} me={me} refresh={refresh} />}
    </Gate>
  ),
);
