import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { Entry } from "./files";

// The native drag snapshot cannot change opacity as the pointer crosses folders.
// Keep only the entry in the moving layer. The menu is a sibling of the entry.
function preview(button: HTMLElement, count: number) {
  const layer = document.createElement("div");
  const list = !!button.closest(".list");
  layer.className = "drag-preview " + (list ? "list" : "cards");
  layer.setAttribute("aria-hidden", "true");
  layer.inert = true;
  const card = document.createElement("div");
  card.className = button.closest("article")!.className;
  card.append(button.cloneNode(true));
  layer.append(card);
  if (count > 1) layer.dataset.count = String(count);
  const width = button.getBoundingClientRect().width;
  layer.style.width = Math.min(width, list ? 300 : 260) + "px";
  document.body.append(layer);
  return layer;
}

export function useItemDrag(
  writable: (path: string) => boolean,
  drop: (items: Entry[], action: "copy" | "move", path: string) => void,
) {
  const [dragging, setDragging] = useState<Entry[]>([]);
  const cancel = useRef<() => void>(undefined);
  useEffect(() => () => cancel.current?.(), []);
  function begin(e: ReactPointerEvent<HTMLButtonElement>, group: Entry[]) {
    if (e.button !== 0 || !e.isPrimary || e.pointerType === "touch") return;
    cancel.current?.();
    const button = e.currentTarget;
    const pane = button.closest("main")!;
    const pointer = e.pointerId;
    const startX = e.clientX,
      startY = e.clientY;
    let x = startX,
      y = startY,
      dx = 0,
      dy = 0;
    let layer: HTMLElement | undefined, target: HTMLElement | undefined;
    let frame = 0;
    const events = new AbortController();
    const opts = { signal: events.signal };
    function stop() {
      events.abort();
      cancelAnimationFrame(frame);
      layer?.remove();
      target?.removeAttribute("data-drag-over");
      if (layer) setDragging([]);
      cancel.current = undefined;
    }
    cancel.current = stop;
    function destination() {
      const node = document
        .elementFromPoint(x, y)
        ?.closest<HTMLElement>("[data-folder]");
      const path = node?.dataset.folder;
      if (
        !path ||
        !writable(path) ||
        group.some((f) => f.id === path || path.startsWith(f.id + "/")) ||
        group.every((f) => f.parent === path)
      )
        return;
      return node;
    }
    function hover() {
      const next = destination();
      if (target === next) return;
      target?.removeAttribute("data-drag-over");
      target = next;
      target?.setAttribute("data-drag-over", "");
      layer?.toggleAttribute("data-over", !!target);
    }
    function scroll() {
      frame = 0;
      const r = pane.getBoundingClientRect();
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) return;
      const speed =
        Math.max(0, y - r.bottom + 44) - Math.max(0, r.top + 44 - y);
      if (!speed) return;
      const before = pane.scrollTop;
      pane.scrollTop += speed * 0.4;
      if (before !== pane.scrollTop) {
        hover();
        frame = requestAnimationFrame(scroll);
      }
    }
    window.addEventListener(
      "pointermove",
      (ev) => {
        if (ev.pointerId !== pointer) return;
        x = ev.clientX;
        y = ev.clientY;
        if (!layer) {
          if (Math.hypot(x - startX, y - startY) < 5) return;
          // Capturing on the pane keeps release from also clicking the file.
          pane.setPointerCapture(pointer);
          const box = button.getBoundingClientRect();
          layer = preview(button, group.length);
          dx = ((startX - box.left) * layer.offsetWidth) / box.width;
          dy = ((startY - box.top) * layer.offsetHeight) / box.height;
          setDragging(group);
        }
        layer.style.transform =
          "translate3d(" +
          Math.round(x - dx) +
          "px," +
          Math.round(y - dy) +
          "px,0)";
        hover();
        if (!frame) frame = requestAnimationFrame(scroll);
      },
      opts,
    );
    window.addEventListener(
      "pointerup",
      (ev) => {
        if (ev.pointerId !== pointer) return;
        x = ev.clientX;
        y = ev.clientY;
        const path = layer && destination()?.dataset.folder;
        stop();
        if (!path) return;
        const copy =
          ev.altKey ||
          ev.ctrlKey ||
          group.some(
            (f) =>
              !writable(f.parent) ||
              f.parent.split("/")[0] !== path.split("/")[0],
          );
        drop(group, copy ? "copy" : "move", path);
      },
      opts,
    );
    window.addEventListener(
      "keydown",
      (ev) => {
        if (!layer) return;
        if (ev.key === "Escape") stop();
        ev.preventDefault();
        ev.stopPropagation();
      },
      { ...opts, capture: true },
    );
    window.addEventListener("blur", stop, opts);
    window.addEventListener("popstate", stop, opts);
    window.addEventListener("pointercancel", stop, opts);
    pane.addEventListener("lostpointercapture", stop, opts);
  }
  return { begin, dragging };
}
