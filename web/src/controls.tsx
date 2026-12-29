import { Loading } from "./loading";
import * as Context from "@radix-ui/react-context-menu";
import { api, homeLocation, type Me } from "./api";
import { MiniFolder, NappingCat } from "./art";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Archive,
  ArrowDown,
  Bookmark,
  Check,
  CircleInfo,
  ChevronDown,
  Clock,
  Close,
  Download,
  Eye,
  File,
  Folder,
  Copy,
  FolderPlus,
  Upload,
  Gear,
  Lock,
  Logout,
  MinusBox,
  Moon,
  Pencil,
  Server,
  Star,
  Sun,
  Trash,
  Undo,
} from "pixelarticons/react";
import { download, formatSize, kinds, sections, type Entry } from "./files";

export function Popup({
  button,
  children,
}: {
  button: ReactNode;
  children: ReactNode;
}) {
  return (
    <Menu.Root>
      <Menu.Trigger asChild>{button}</Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align="end"
          sideOffset={6}
          collisionPadding={10}
          className="popover"
          onCloseAutoFocus={(event) => {
            if (document.querySelector(".modal,.preview"))
              event.preventDefault();
          }}
        >
          {children}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
export function Choice({
  onClick,
  children,
  checked,
  danger = false,
  context = false,
}: {
  onClick: () => void;
  children: ReactNode;
  checked?: boolean;
  danger?: boolean;
  context?: boolean;
}) {
  const Item = context ? Context.Item : Menu.Item;
  return (
    <Item className={danger ? "danger" : ""} onSelect={onClick}>
      {children}
      {checked && <Check width={16} height={16} className="ml-auto" />}
    </Item>
  );
}
export const Divider = Menu.Separator;
export type PromptState =
  | { mode: "new" | "rename" | "info" | "delete"; item?: Entry }
  | { mode: "permissions"; items: Entry[]; item?: never }
  | { mode: "trash"; items: Entry[]; item?: never };
function detailsLabel(item?: Entry) {
  return item?.kind === "folder" ? "Folder details" : "File details";
}
export function FileActions({
  context = false,
  batch,
  entry,
  transfer,
  readOnly,
  open,
  downloadZip,
  prompt,
  patch,
}: {
  context?: boolean;
  batch?: ReactNode;
  entry: Entry;
  transfer: (mode: "copy" | "move") => void;
  readOnly: boolean;
  open: () => void;
  downloadZip: () => void;
  prompt: (state: PromptState) => void;
  patch: (v: Partial<Entry>) => void;
}) {
  const folder = entry.kind === "folder";
  const modal = (mode: "rename" | "info" | "delete") => () =>
    prompt({ mode, item: entry });
  const actions = batch ?? (
    <>
      {!entry.trash && (
        <>
          <Choice context={context} onClick={open}>
            {folder ? <Folder /> : <Eye />}
            {folder ? "Open folder" : "Preview"}
          </Choice>
          {!folder && (
            <Choice context={context} onClick={() => download(entry)}>
              <Download />
              Download
            </Choice>
          )}
          <Choice context={context} onClick={downloadZip}>
            {folder ? <Download /> : <Archive />}
            Download ZIP
          </Choice>
          <Choice
            context={context}
            onClick={() => patch({ starred: !entry.starred })}
          >
            <Star />
            {entry.starred ? "Remove star" : "Add to starred"}
          </Choice>
          {folder && (
            <Choice
              context={context}
              onClick={() => patch({ pinned: !entry.pinned })}
            >
              {entry.pinned ? <MinusBox /> : <Bookmark />}
              {entry.pinned ? "Unpin folder" : "Pin folder"}
            </Choice>
          )}
          <Choice context={context} onClick={() => transfer("copy")}>
            <Copy />
            Copy to…
          </Choice>
          {!readOnly && (
            <Choice context={context} onClick={() => transfer("move")}>
              <Folder />
              Move to…
            </Choice>
          )}
          {!readOnly && (
            <Choice context={context} onClick={modal("rename")}>
              <Pencil />
              Rename
            </Choice>
          )}
          {!readOnly && (
            <Choice
              context={context}
              onClick={() => prompt({ mode: "permissions", items: [entry] })}
            >
              <Lock />
              Edit permissions
            </Choice>
          )}
        </>
      )}
      <Choice context={context} onClick={modal("info")}>
        <CircleInfo />
        {detailsLabel(entry)}
      </Choice>
      {!readOnly && (
        <>
          {context ? <Context.Separator /> : <Divider />}
          {entry.trash && (
            <Choice context={context} onClick={() => patch({ trash: false })}>
              <Undo />
              Restore
            </Choice>
          )}
          <Choice
            context={context}
            danger
            onClick={
              entry.trash
                ? modal("delete")
                : () => prompt({ mode: "trash", items: [entry] })
            }
          >
            <Trash />
            {entry.trash ? "Delete permanently" : "Move to trash"}
          </Choice>
        </>
      )}
    </>
  );
  if (context) return actions;
  return (
    <Popup
      button={
        <button className="tool dots" aria-label={"Actions for " + entry.name}>
          <svg
            aria-hidden="true"
            viewBox="0 0 18 18"
            width={18}
            height={18}
            fill="currentColor"
          >
            <path d="M2 8h3v3H2zM8 8h3v3H8zM14 8h3v3h-3z" />
          </svg>
        </button>
      }
    >
      {actions}
    </Popup>
  );
}
export function Modal({
  title,
  close,
  busy = false,
  focusTitle = false,
  children,
}: {
  title: string;
  close: () => void;
  busy?: boolean;
  focusTitle?: boolean;
  children: ReactNode;
}) {
  return (
    <Dialog.Root
      open
      onOpenChange={(v) => {
        if (!v && !busy) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="veil" />
        <Dialog.Content
          className="modal"
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            const field = (
              event.target as HTMLElement
            ).querySelector<HTMLElement>("input:enabled, [data-initial-focus]");
            if (field) {
              event.preventDefault();
              field.focus();
              if (field instanceof HTMLInputElement) field.select();
            }
          }}
        >
          <header className="mb-5 flex items-center justify-between">
            <Dialog.Title
              className="font-semibold text-lg"
              tabIndex={focusTitle ? -1 : undefined}
              data-initial-focus={focusTitle || undefined}
            >
              {title}
            </Dialog.Title>
            <Dialog.Close asChild>
              <button className="tool" aria-label="Close" disabled={busy}>
                <Close width={20} height={20} />
              </button>
            </Dialog.Close>
          </header>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
function TrashSelection({ items }: { items: Entry[] }) {
  const multipleParents = items.some(
    (entry) => entry.parent !== items[0].parent,
  );
  const list = useRef<HTMLUListElement>(null);
  // Null means everything fits. Keep the hint's space at zero to avoid moving the buttons.
  const [remaining, setRemaining] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = list.current!;
    const rows = Array.from(el.children);
    const measure = () => {
      if (el.scrollHeight <= el.clientHeight) {
        setRemaining(null);
        return;
      }
      // Names can wrap. Count rows extending below the viewport, allowing for rounding.
      const bottom = el.getBoundingClientRect().bottom + 1;
      const next = rows.findIndex(
        (row) => row.getBoundingClientRect().bottom > bottom,
      );
      setRemaining(next < 0 ? 0 : rows.length - next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    for (const row of rows) observer.observe(row);
    el.addEventListener("scroll", measure);
    return () => {
      el.removeEventListener("scroll", measure);
      observer.disconnect();
    };
  }, [items]);

  return (
    <>
      <ul ref={list} className="trash-selection">
        {items.map((entry) => {
          const Icon = entry.kind === "folder" ? Folder : File;
          return (
            <li key={entry.id}>
              <Icon width={18} height={18} />
              <div className="min-w-0">
                <bdi>{entry.name}</bdi>
                {multipleParents && (
                  <div className="muted text-xs">{entry.parent}</div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {remaining !== null && (
        <div className="muted text-xs flex items-center justify-center gap-1 h-6 pt-2 tabular-nums">
          {remaining > 0 && (
            <>
              <ArrowDown width={14} height={14} aria-hidden="true" />
              {remaining} more
            </>
          )}
        </div>
      )}
    </>
  );
}

export function EntryPrompt({
  state,
  close,
  accept,
  conflict,
  parent,
}: {
  state: Exclude<PromptState, { mode: "permissions" }>;
  close: () => void;
  accept: (name: string) => void;
  conflict: (s: string) => boolean;
  parent: string;
}) {
  const { mode, item } = state;
  const [name, setName] = useState(item?.name || "");
  const isForm = mode === "new" || mode === "rename";
  const trash = mode === "trash" ? state.items : [];
  const clean = name.trim();
  const error =
    isForm && clean
      ? conflict(clean)
        ? "That name is already in use."
        : /[\\/]/.test(clean) || [".", ".."].includes(clean)
          ? "Choose a valid name."
          : ""
      : "";
  return (
    <Modal
      title={
        {
          new: "New folder",
          rename: "Rename",
          info: detailsLabel(item),
          trash:
            trash.length > 1
              ? "Move " + trash.length + " items to trash?"
              : "Move to trash?",
          delete: "Delete permanently?",
        }[mode]
      }
      close={close}
    >
      {mode === "info" && item ? (
        <dl className="details">
          {Object.entries({
            Name: item.name,
            Kind: kinds[item.kind],
            Location: parent,
            Modified: new Date(item.time).toLocaleString(),
            ...(item.kind !== "folder" ? { Size: formatSize(item.size) } : {}),
            "Owner ID": item.uid,
            "Group ID": item.gid,
            Permissions: item.mode.toString(8).padStart(3, "0"),
          }).map(([key, v]) => (
            <div key={key} className="flex items-start gap-4 py-2">
              <dt className="muted min-w-20">{key}</dt>
              <dd className="break-all">{v}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!error && (!isForm || clean)) accept(clean);
          }}
        >
          {isForm ? (
            <label className="flex flex-col gap-2 font-medium">
              {mode === "new" ? "Folder name" : "Name"}
              <input
                className="field"
                placeholder="Untitled folder"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              {error && <span className="danger">{error}</span>}
            </label>
          ) : mode === "trash" ? (
            <TrashSelection items={trash} />
          ) : (
            <p className="break-words">
              Deleting “{item?.name}” from Trash cannot be undone. Confirm with
              your passkey.
            </p>
          )}
          <footer className="flex gap-2 justify-end mt-6">
            <button
              type="button"
              className="secondary"
              onClick={close}
              data-initial-focus={!isForm || undefined}
            >
              Cancel
            </button>
            <button
              type="submit"
              className={isForm ? "primary" : "primary remove"}
              disabled={isForm && (!clean || !!error)}
            >
              {mode === "new"
                ? "Create folder"
                : mode === "rename"
                  ? "Save"
                  : mode === "trash"
                    ? "Move to trash"
                    : "Delete"}
            </button>
          </footer>
        </form>
      )}
    </Modal>
  );
}
const destinations = [
  ["home", Folder],
  ["recent", Clock],
  ["starred", Star],
  ["trash", Trash],
] as const;
export function Sidebar({
  where,
  go,
  pins,
  me,
  dropTarget,
  activeTransfers,
  storageSummary,
  dark,
  theme,
  onSignOut,
  close,
  settings,
}: {
  where: string;
  go: (dest: string) => void;
  pins: Entry[];
  me: Me;
  dropTarget?: string;
  activeTransfers: number;
  storageSummary: () => void;
  dark: boolean;
  theme: () => void;
  onSignOut: (() => void) | undefined;
  close?: () => void;
  settings: (section: "account" | "server") => void;
}) {
  const home = homeLocation(me);
  const storage =
    me.locations.find((r) => where.split("/")[0] === r.id) ?? home;
  const current = pins.some((pin) => pin.id === where)
    ? where
    : where.split("/")[0];
  const nav = (id: string, label: string, icon: ReactNode) => {
    const path = id === "home" ? home?.id : id;
    const root = me.locations.find((r) => r.id === path?.split("/")[0]);
    const active = current === id || (id === "home" && current === home?.id);
    return (
      <button
        key={id}
        data-folder={root && path}
        data-drop={(!!path && path === dropTarget) || undefined}
        onClick={() => go(id)}
        className={"nav-item " + (active ? "active" : "")}
        aria-current={active ? "page" : undefined}
      >
        {icon}
        <span className="truncate">{label}</span>
        {root?.access === "read" && (
          <Lock className="ml-auto" width={14} height={14} />
        )}
      </button>
    );
  };
  return (
    <aside className="sidebar">
      <div className="brand flex items-center">
        <button
          className="flex items-center gap-2.5"
          onClick={() => go("home")}
        >
          <img width={40} height={40} alt="" src="/assets/pantry.svg" />
          Pantry
        </button>
        {close && (
          <button
            className="tool ml-auto"
            aria-label="Close navigation"
            onClick={close}
          >
            <Close width={18} height={18} />
          </button>
        )}
      </div>
      <nav className="overflow-y-auto grow">
        {destinations.map(([id, Icon]) =>
          nav(id, sections[id], <Icon width={19} height={19} />),
        )}
        {!!pins.length && (
          <div className="nav-section">
            <h2>Pinned</h2>
            {pins.map((folder) =>
              nav(folder.id, folder.name, <MiniFolder color={folder.color} />),
            )}
          </div>
        )}
        <div className="nav-section">
          <h2>Locations</h2>
          {me.locations
            .filter((r) => r.id !== home?.id)
            .map((r) => nav(r.id, r.name, <Server width={19} height={19} />))}
          <button
            className={"nav-item " + (where === "@transfers" ? "active" : "")}
            aria-current={where === "@transfers" ? "page" : undefined}
            onClick={() => go("@transfers")}
            aria-label="Transfers"
          >
            <Download width={19} height={19} />
            Transfers
            {activeTransfers > 0 && (
              <span className="ml-auto transfer-count">{activeTransfers}</span>
            )}
          </button>
        </div>
      </nav>
      <button
        className="usage"
        aria-label="Storage summary"
        onClick={storageSummary}
      >
        <div className="storage-label">
          Storage
          <NappingCat />
        </div>
        <div className="meter">
          <div
            style={{
              width:
                (storage?.capacity
                  ? (1 - storage.free / storage.capacity) * 100
                  : 0) + "%",
            }}
          />
        </div>
        <div className="muted">
          {storage?.capacity
            ? formatSize(storage.capacity - storage.free) +
              " of " +
              formatSize(storage.capacity) +
              " used"
            : "No locations assigned"}
        </div>
      </button>
      <footer>
        <div className="account flex items-center">
          <span className="avatar">{me.name[0].toUpperCase()}</span>
          <div className="leading-tight grow min-w-0">
            <div className="font-semibold truncate">{me.name}</div>
          </div>
          <button
            className="tool"
            title="Sign out"
            aria-label="Sign out"
            disabled={!onSignOut}
            onClick={onSignOut}
          >
            <Logout width={20} height={20} />
          </button>
          <Popup
            button={
              <button className="tool" aria-label="Settings">
                <Gear width={19} height={19} />
              </button>
            }
          >
            <Choice onClick={theme}>
              {dark ? <Sun /> : <Moon />}
              {dark ? "Light mode" : "Dark mode"}
            </Choice>
            {me.admin && (
              <Choice onClick={() => settings("server")}>
                <Server />
                Server settings
              </Choice>
            )}
            <Choice onClick={() => settings("account")}>
              <CircleInfo />
              Account settings
            </Choice>
          </Popup>
        </div>
        <div className="build-version truncate">
          {process.env.PANTRY_VERSION}
        </div>
      </footer>
    </aside>
  );
}
export function ThemeButton({
  dark,
  toggle,
}: {
  dark: boolean;
  toggle: () => void;
}) {
  const Icon = dark ? Sun : Moon;
  const name = dark ? "Switch to light mode" : "Switch to dark mode";
  return (
    <button
      className="tool theme-toggle"
      title={name}
      aria-label={name}
      onClick={toggle}
    >
      <Icon width={20} height={20} />
    </button>
  );
}
export function Group({
  title,
  count,
  tools,
  children,
}: {
  title: string;
  count: number;
  tools?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="collection">
      <div className="collection-label">
        <h2 className="inline-flex items-center gap-2">
          {title}
          <span className="count">{count.toLocaleString()}</span>
        </h2>
        {tools}
      </div>
      {children}
    </section>
  );
}

export function FolderActions({
  upload,
  uploadFolder,
  create,
  selectAll,
  readonly,
}: {
  upload: () => void;
  uploadFolder: () => void;
  create: () => void;
  selectAll?: () => void;
  readonly: boolean;
}) {
  return (
    <>
      {!readonly && (
        <>
          <Choice context onClick={upload}>
            <Upload />
            Upload files
          </Choice>
          <Choice context onClick={uploadFolder}>
            <Folder />
            Upload folder
          </Choice>
          <Choice context onClick={create}>
            <FolderPlus />
            New folder
          </Choice>
        </>
      )}
      {selectAll && (
        <Choice context onClick={selectAll}>
          <Check />
          Select all
        </Choice>
      )}
      {readonly && !selectAll && (
        <Context.Item disabled>
          <Lock />
          No items
        </Context.Item>
      )}
    </>
  );
}
function Breakdown({ id }: { id: string }) {
  type Ranking = { items: [string, number][]; partial: boolean };
  const [ranking, setRanking] = useState<Ranking | null>();
  useEffect(() => {
    const controller = new AbortController();
    void api<Ranking>(
      "usage?path=" + encodeURIComponent(id),
      undefined,
      controller.signal,
    )
      .then(setRanking)
      .catch(() => {
        if (!controller.signal.aborted) setRanking(null);
      });
    return () => controller.abort();
  }, [id]);
  if (ranking === undefined) return <Loading>Checking sizes…</Loading>;
  if (!ranking) return <small>Sizes unavailable</small>;
  return (
    <div className="space-ranking text-xs">
      <strong>
        {ranking.partial
          ? "Largest found · partial scan"
          : ranking.items.length
            ? "Largest items"
            : "No files"}
      </strong>
      {ranking.items.map(([name, bytes]) => (
        <div key={name} className="flex items-center justify-between gap-3">
          <span className="truncate" title={name}>
            {name}
          </span>
          <span className="shrink-0">{formatSize(bytes)}</span>
        </div>
      ))}
    </div>
  );
}

export function StorageSummary({ me, close }: { me: Me; close: () => void }) {
  const { locations } = me;
  const [expanded, setExpanded] = useState<string>();
  return (
    <Modal title="Storage" close={close}>
      <div className="summary-locations">
        {!locations.length && <p>No locations assigned</p>}
        {locations.map((loc) => {
          const open = expanded === loc.id;
          const used = loc.capacity - loc.free;
          const percent = loc.capacity ? (100 * used) / loc.capacity : 0;
          return (
            <div key={loc.id}>
              <button
                className="flex w-full items-center gap-2"
                aria-label={"Breakdown for " + loc.name}
                aria-expanded={open}
                onClick={() => setExpanded(open ? undefined : loc.id)}
              >
                <Server width={17} height={17} />
                <strong>{loc.name}</strong>
                {loc.access === "read" && <Lock width={13} height={13} />}
                <span className="ml-auto">
                  {loc.capacity ? percent.toFixed(1) + "%" : "—"}
                </span>
                <ChevronDown
                  width={14}
                  height={14}
                  className={open ? "rotate-180" : ""}
                />
              </button>
              {loc.capacity ? (
                <>
                  <div
                    className="meter"
                    role="meter"
                    aria-label={loc.name}
                    aria-valuenow={percent}
                  >
                    <div style={{ width: percent + "%" }} />
                  </div>
                  <div className="flex justify-between muted text-xs">
                    <span>{formatSize(used)} used</span>
                    <span>{formatSize(loc.free)} free</span>
                  </div>
                </>
              ) : (
                <small>Capacity unavailable</small>
              )}
              {open && <Breakdown id={loc.id} />}
            </div>
          );
        })}
      </div>
    </Modal>
  );
}
