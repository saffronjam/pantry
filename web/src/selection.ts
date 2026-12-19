import {
  useRef,
  useState,
  type MouseEvent,
  type DragEvent,
  type PointerEvent,
} from "react";
import type { Entry } from "./files";

export type UploadTree = {
  folders: string[];
  files: { file: File; parent: string }[];
};

export function fileTree(files: File[]): UploadTree {
  const folders = new Set<string>();
  const entries = files.map((file) => {
    const names = file.webkitRelativePath.split("/").slice(0, -1);
    for (let i = 1; i <= names.length; i++)
      folders.add(names.slice(0, i).join("/"));
    return { file, parent: names.join("/") };
  });
  return { folders: [...folders], files: entries };
}

export async function droppedTree(data: DataTransfer): Promise<UploadTree> {
  // Capture all handles synchronously. Browsers revoke access after the drop event.
  const entries = Array.from(data.items)
    .filter((i) => i.kind === "file")
    .map((i) => i.webkitGetAsEntry?.());
  if (!entries.length || entries.some((e) => !e))
    return fileTree(Array.from(data.files));
  const result: UploadTree = { folders: [], files: [] };
  async function visit(entry: FileSystemEntry, parent: string) {
    if (entry.isFile) {
      const file = await new Promise<File>((ok, fail) =>
        (entry as FileSystemFileEntry).file(ok, fail),
      );
      result.files.push({ file, parent });
      return;
    }
    const folder = parent ? parent + "/" + entry.name : entry.name;
    result.folders.push(folder);
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    // Chromium returns directories in batches of at most 100 entries.
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((ok, fail) =>
        reader.readEntries(ok, fail),
      );
      if (!batch.length) break;
      for (const child of batch) await visit(child, folder);
    }
  }
  for (const entry of entries) if (entry) await visit(entry, "");
  return result;
}

const internal = "application/x-pantry-selection";
type Point = { x: number; y: number };
type Rectangle = { left: number; top: number; width: number; height: number };
type Origin = Point & { base: string[]; pointer: number };

export function useSelection(items: Entry[]) {
  const [ids, setIds] = useState<string[]>([]);
  const [box, setBox] = useState<Rectangle>();
  const [context, setContext] = useState<string>();
  const start = useRef<Origin>(undefined);
  const anchor = useRef<string>(undefined);
  const dragging = useRef<Entry[]>([]);
  const selected = items.filter((item) => ids.includes(item.id));
  const clear = () => {
    setIds([]);
    anchor.current = undefined;
    setContext(undefined);
  };
  function select(e: MouseEvent, item: Entry) {
    const pos = items.findIndex((i) => i.id === anchor.current);
    const i = items.indexOf(item);
    if (e.shiftKey && pos >= 0) {
      setIds(
        items.slice(Math.min(i, pos), Math.max(i, pos) + 1).map((f) => f.id),
      );
      return true;
    }
    anchor.current = item.id;
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      setIds((prev) =>
        prev.includes(item.id)
          ? prev.filter((id) => id !== item.id)
          : [...prev, item.id],
      );
      return true;
    }
    setIds([]);
    return false;
  }
  function contextMenu(e: MouseEvent) {
    const id = (e.target as HTMLElement).closest<HTMLElement>("[data-entry]")
      ?.dataset.entry;
    setContext(id);
    if (!id) setIds([]);
    else if (!ids.includes(id)) setIds([id]);
  }
  function pointerDown(e: PointerEvent<HTMLElement>) {
    if (
      e.button !== 0 ||
      e.pointerType === "touch" ||
      (e.target as HTMLElement).closest(
        "button,article,input,select,a,[role=menuitem]",
      )
    )
      return;
    if (
      e.clientX >=
      e.currentTarget.getBoundingClientRect().left + e.currentTarget.clientWidth
    )
      return;
    const base = e.ctrlKey || e.metaKey || e.shiftKey ? ids : [];
    start.current = { x: e.clientX, y: e.clientY, base, pointer: e.pointerId };
    setIds(base);
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function pointerMove(e: PointerEvent<HTMLElement>) {
    const origin = start.current;
    if (!origin || e.pointerId !== origin.pointer) return;
    const left = Math.min(origin.x, e.clientX),
      top = Math.min(origin.y, e.clientY);
    const right = Math.max(origin.x, e.clientX),
      bottom = Math.max(origin.y, e.clientY);
    if (!box && right - left + bottom - top < 5) return;
    setBox({ left, top, width: right - left, height: bottom - top });
    const hit = new Set(origin.base);
    for (const node of e.currentTarget.querySelectorAll<HTMLElement>(
      "[data-entry]",
    )) {
      const r = node.getBoundingClientRect();
      if (r.left < right && r.right > left && r.top < bottom && r.bottom > top)
        hit.add(node.dataset.entry!);
    }
    setIds([...hit]);
  }
  function finish() {
    start.current = undefined;
    setBox(undefined);
  }
  function drag(e: DragEvent, item: Entry) {
    const group = ids.includes(item.id) ? selected : [item];
    dragging.current = group;
    setIds(group.map((i) => i.id));
    e.dataTransfer.effectAllowed = "copyMove";
    e.dataTransfer.setData(internal, String(group.length));
  }
  function endDrag() {
    dragging.current = [];
  }
  function dragged(e: DragEvent) {
    return e.dataTransfer.types.includes(internal) ? dragging.current : [];
  }
  const area = {
    onPointerDown: pointerDown,
    onPointerMove: pointerMove,
    onPointerUp: finish,
    onPointerCancel: finish,
    onLostPointerCapture: finish,
    onContextMenu: contextMenu,
  };
  return {
    area,
    select,
    box,
    selected,
    context: items.find((i) => i.id === context),
    clear,
    drag,
    dragged,
    endDrag,
    all: () => setIds(items.map((i) => i.id)),
  };
}
