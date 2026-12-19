import { Starred } from "./art";
import { ThemeButton } from "./controls";
import { lazy, Suspense, useState, useRef, useEffect } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Expand,
  Collapse,
  ChevronLeft,
  ChevronRight,
  Close,
  Code as CodeIcon,
  Download,
  File,
  FileText,
  Image,
  Music,
  Star,
  Video,
  ZoomIn,
  ZoomOut,
} from "pixelarticons/react";
import { InspectorPanel } from "./inspect/panel";
import { inspectorFor } from "./inspect/types";
const Pdf = lazy(() => import("./pdf"));
import { download, ext, formatSize, type Entry, type Kind } from "./files";

export function FileIcon({ kind, size = 18 }: { kind: Kind; size?: number }) {
  const Icon = {
    image: Image,
    video: Video,
    pdf: FileText,
    audio: Music,
    code: CodeIcon,
    text: FileText,
    other: File,
    folder: File,
  }[kind];
  return <Icon width={size} height={size} className={"file-icon " + kind} />;
}

function Record() {
  return (
    <span className="record-art">
      <span className="vinyl" />
      <span className="sleeve">
        <span />
      </span>
    </span>
  );
}

function largeDocument(item: Entry) {
  return item.size > 8 * 1024 * 1024 && item.kind === "image";
}
function SourceCard({ item }: { item: Entry }) {
  const ref = useRef<HTMLPreElement>(null);
  const [snippet, setSnippet] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const watcher = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      watcher.disconnect();
      void fetch(item.src!, {
        headers: { Range: "bytes=0-439" },
        cache: "no-store",
        signal: controller.signal,
      })
        .then(async (res) => {
          if (
            res.status === 206 &&
            Number(res.headers.get("content-length")) <= 440
          )
            setSnippet(await res.text());
        })
        .catch(() => {});
    });
    watcher.observe(ref.current!);
    return () => {
      watcher.disconnect();
      controller.abort();
    };
  }, [item.src]);
  return (
    <pre ref={ref} className="syntax mini">
      <code>{snippet}</code>
    </pre>
  );
}
export function Thumbnail({ item }: { item: Entry }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className={"thumb " + item.kind}>
      {!item.trash &&
      item.size > 0 &&
      item.size <= 256 * 1024 &&
      (item.kind === "code" || item.kind === "text") ? (
        <SourceCard item={item} />
      ) : !item.trash &&
        item.kind === "video" &&
        item.size < 8 * 1024 * 1024 &&
        !failed ? (
        <>
          <video
            muted
            playsInline
            src={item.src + "#t=0.1"}
            preload="metadata"
            onError={() => setFailed(true)}
          />
          <span className="play">▶</span>
        </>
      ) : !item.trash &&
        item.kind === "image" &&
        !failed &&
        item.size <= 32 * 1024 * 1024 ? (
        <img
          loading="lazy"
          alt=""
          src={item.src?.replace("/content?", "/thumbnail?")}
          onError={() => setFailed(true)}
        />
      ) : item.kind === "audio" ? (
        <Record />
      ) : (
        <div className="file-thumb">
          <FileIcon kind={item.kind} size={40} />
          <span>{ext(item.name).toUpperCase().slice(0, 12)}</span>
        </div>
      )}
    </div>
  );
}
function Content({ item }: { item: Entry }) {
  const [zoom, setZoom] = useState(false);
  const [error, setError] = useState(false);
  const [allowLarge, setAllowLarge] = useState(false);
  const inspector = inspectorFor(item);
  if (inspector) return <InspectorPanel item={item} inspector={inspector} />;
  if (largeDocument(item) && !allowLarge)
    return (
      <Overview
        item={item}
        label="Open full file"
        inspect={() => setAllowLarge(true)}
      />
    );
  if (error)
    return (
      <div className="flex flex-col items-center gap-5">
        <File width={56} height={56} />
        Preview unavailable
        <button className="primary" onClick={() => download(item)}>
          Download file
        </button>
      </div>
    );
  if (item.kind === "video")
    return (
      <video
        className="movie"
        key={item.id}
        autoPlay
        controls
        playsInline
        src={item.src}
        onError={() => setError(true)}
      />
    );
  if (item.kind === "audio")
    return (
      <div className="sound-player flex flex-col items-center gap-6">
        <Record />
        <p className="font-semibold">{item.name}</p>
        <audio
          controls
          autoPlay
          src={item.src}
          onError={() => setError(true)}
        />
      </div>
    );
  if (item.kind === "pdf")
    return (
      <Suspense fallback="Loading PDF…">
        <Pdf item={item} />
      </Suspense>
    );
  return (
    <button
      aria-label={zoom ? "Zoom out" : "Zoom in"}
      className={"large-image " + item.kind + (zoom ? " zoom" : "")}
      onClick={() => setZoom(!zoom)}
    >
      <img alt={item.name} src={item.src} onError={() => setError(true)} />
      <span>{zoom ? <ZoomOut /> : <ZoomIn />}</span>
    </button>
  );
}

function Overview({
  item,
  inspect,
  label = "Inspect file",
}: {
  item: Entry;
  inspect: () => void;
  label?: string;
}) {
  return (
    <div className="overview">
      <FileIcon kind={item.kind} size={56} />
      <strong>{item.name}</strong>
      <p>
        {ext(item.name).toUpperCase()} · {formatSize(item.size)}
      </p>
      <button className="primary" onClick={inspect}>
        {label}
      </button>
    </div>
  );
}
export function Preview({
  quick,
  inspect,
  item,
  dark,
  toggleTheme,
  onClose,
  toggleStar,
  change,
  index,
  total,
}: {
  item: Entry;
  dark: boolean;
  toggleTheme: () => void;
  onClose: () => void;
  toggleStar: () => void;
  change: (direction: number) => void;
  index: number;
  total: number;
  quick: boolean;
  inspect: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="veil media-overlay" />
        <Dialog.Content
          className={
            "preview" + (expanded ? " expanded" : "") + (quick ? " quick" : "")
          }
          aria-describedby={undefined}
          onKeyDown={(e) => {
            if (
              (e.target as HTMLElement).closest("video,audio,input,.inspector")
            )
              return;
            if (e.key === "ArrowLeft") change(-1);
            if (e.key === "ArrowRight") change(1);
          }}
        >
          <header className="flex items-center gap-3">
            <FileIcon kind={item.kind} size={21} />
            <Dialog.Title className="truncate font-medium">
              {item.name}
            </Dialog.Title>
            <span className="text-sm muted max-sm:hidden">
              {formatSize(item.size)}
            </span>
            <div className="ml-auto flex items-center gap-1">
              <ThemeButton dark={dark} toggle={toggleTheme} />
              <button
                className="tool"
                aria-label={item.starred ? "Remove star" : "Add star"}
                onClick={toggleStar}
              >
                {item.starred ? (
                  <Starred size={20} />
                ) : (
                  <Star width={20} height={20} />
                )}
              </button>
              <button
                className="tool"
                aria-label="Download"
                onClick={() => download(item)}
              >
                <Download width={20} height={20} />
              </button>
              {!quick && (
                <button
                  className="tool expand-preview"
                  aria-label={expanded ? "Restore preview" : "Expand preview"}
                  onClick={() => setExpanded(!expanded)}
                >
                  {expanded ? (
                    <Collapse width={20} height={20} />
                  ) : (
                    <Expand width={20} height={20} />
                  )}
                </button>
              )}
              <Dialog.Close asChild>
                <button className="tool" aria-label="Close preview">
                  <Close width={22} height={22} />
                </button>
              </Dialog.Close>
            </div>
          </header>
          <main className="view-content">
            {quick ? (
              <Overview item={item} inspect={inspect} />
            ) : (
              <Content key={item.id} item={item} />
            )}
          </main>
          <footer className="flex justify-center gap-4 items-center text-sm">
            <button
              className="tool"
              aria-label="Previous file"
              disabled={total <= 1}
              onClick={() => change(-1)}
            >
              <ChevronLeft />
            </button>
            <span>
              {index + 1} of {total}
            </span>
            <button
              className="tool"
              aria-label="Next file"
              disabled={total <= 1}
              onClick={() => change(1)}
            >
              <ChevronRight />
            </button>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
