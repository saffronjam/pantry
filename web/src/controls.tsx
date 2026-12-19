import type { Me } from "./api";
import { MiniFolder, NappingCat } from "./art";
import { useState, type ReactNode } from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Bookmark,
  Check,
  ChevronDown,
  CircleInfo,
  Clock,
  Close,
  Download,
  Eye,
  Folder,
  Gear,
  Lock,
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
}: {
  onClick: () => void;
  children: ReactNode;
  checked?: boolean;
  danger?: boolean;
}) {
  return (
    <Menu.Item className={danger ? "danger" : ""} onSelect={onClick}>
      {children}
      {checked && <Check width={16} height={16} className="ml-auto" />}
    </Menu.Item>
  );
}
export const Divider = Menu.Separator;
export type PromptState = {
  mode: "new" | "rename" | "info" | "delete";
  item?: Entry;
};
export function FileActions({
  entry,
  transfer,
  readOnly,
  open,
  prompt,
  patch,
  remove,
}: {
  entry: Entry;
  transfer: (mode: "copy" | "move") => void;
  readOnly: boolean;
  open: () => void;
  prompt: (state: PromptState) => void;
  patch: (v: Partial<Entry>) => void;
  remove: (v: Entry) => void;
}) {
  const folder = entry.kind === "folder";
  const modal = (mode: PromptState["mode"]) => () =>
    prompt({ mode, item: entry });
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
      {!entry.trash && (
        <Choice onClick={open}>
          {folder ? <Folder /> : <Eye />}
          {folder ? "Open folder" : "Preview"}
        </Choice>
      )}
      {!folder && !entry.trash && (
        <Choice onClick={() => download(entry)}>
          <Download />
          Download
        </Choice>
      )}
      {!entry.trash && (
        <>
          <Choice onClick={() => patch({ starred: !entry.starred })}>
            <Star />
            {entry.starred ? "Remove star" : "Add to starred"}
          </Choice>
          {folder && (
            <Choice onClick={() => patch({ pinned: !entry.pinned })}>
              {entry.pinned ? <MinusBox /> : <Bookmark />}
              {entry.pinned ? "Unpin folder" : "Pin folder"}
            </Choice>
          )}
          <Choice onClick={() => transfer("copy")}>
            <Folder />
            Copy to…
          </Choice>
          {!readOnly && (
            <Choice onClick={() => transfer("move")}>
              <Folder />
              Move to…
            </Choice>
          )}
          {!readOnly && (
            <Choice onClick={modal("rename")}>
              <Pencil />
              Rename
            </Choice>
          )}
        </>
      )}
      <Choice onClick={modal("info")}>
        <CircleInfo />
        File details
      </Choice>
      {!readOnly && (
        <>
          <Divider />
          {entry.trash && (
            <Choice onClick={() => patch({ trash: false })}>
              <Undo />
              Restore
            </Choice>
          )}
          <Choice
            danger
            onClick={entry.trash ? modal("delete") : () => remove(entry)}
          >
            <Trash />
            {entry.trash ? "Delete permanently" : "Move to trash"}
          </Choice>
        </>
      )}
    </Popup>
  );
}
export function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog.Root
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="veil" />
        <Dialog.Content
          className="modal"
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            const field = (event.target as HTMLElement).querySelector("input");
            if (field) {
              event.preventDefault();
              field.focus();
              field.select();
            }
          }}
        >
          <header className="mb-5 flex items-center justify-between">
            <Dialog.Title className="font-semibold text-lg">
              {title}
            </Dialog.Title>
            <Dialog.Close asChild>
              <button className="tool" aria-label="Close">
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
export function EntryPrompt({
  state,
  close,
  accept,
  conflict,
  parent,
}: {
  state: PromptState;
  close: () => void;
  accept: (name: string) => void;
  conflict: (s: string) => boolean;
  parent: string;
}) {
  const { mode, item } = state;
  const [name, setName] = useState(item?.name || "");
  const isForm = mode === "new" || mode === "rename";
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
          info: "File details",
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
          ) : (
            <p className="break-words">
              This removes “{item?.name}” from the mock until you reload.
            </p>
          )}
          <footer className="flex gap-2 justify-end mt-6">
            <button type="button" className="secondary" onClick={close}>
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
  transfers,
  dark,
  theme,
  close,
  settings,
}: {
  where: string;
  go: (dest: string) => void;
  pins: Entry[];
  me: Me;
  transfers: () => void;
  dark: boolean;
  theme: () => void;
  close?: () => void;
  settings: () => void;
}) {
  const storage =
    me.locations.find((r) => where.split("/")[0] === r.id) ?? me.locations[0];
  const nav = (id: string, label: string, icon: ReactNode) => (
    <button
      key={id}
      onClick={() => go(id)}
      className={"nav-item " + (where === id ? "active" : "")}
      aria-current={where === id ? "page" : undefined}
    >
      {icon}
      <span className="truncate">{label}</span>
      {me.locations.some((r) => r.id === id && r.access === "read") && (
        <Lock className="ml-auto" width={14} height={14} />
      )}
    </button>
  );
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
          {me.locations.map((r) =>
            nav(r.id, r.name, <Server width={19} height={19} />),
          )}
          <button className="nav-item" onClick={transfers}>
            <Download width={19} height={19} />
            Transfers
          </button>
        </div>
      </nav>
      <div className="usage">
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
      </div>
      <footer className="account flex items-center gap-3">
        <span className="avatar">{me.name[0].toUpperCase()}</span>
        <div className="leading-tight grow">
          <div className="font-semibold truncate">{me.name}</div>
        </div>
        <ThemeButton dark={dark} toggle={theme} />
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
          <Choice onClick={settings}>
            <CircleInfo />
            Account settings
          </Choice>
        </Popup>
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
  const [show, setShow] = useState(true);
  return (
    <section className="collection">
      <div className="collection-label">
        <h2>
          <button
            className="inline-flex items-center gap-2"
            aria-expanded={show}
            onClick={() => setShow(!show)}
          >
            {title}
            <span className="count">{count}</span>
            <ChevronDown
              width={16}
              height={16}
              className={show ? "muted" : "muted -rotate-90"}
            />
          </button>
        </h2>
        {tools}
      </div>
      {show && children}
    </section>
  );
}
