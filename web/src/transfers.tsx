import {
  Upload,
  Copy,
  Pause,
  Play,
  Check,
  Close,
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
} from "pixelarticons/react";
import { Loading, useDelayed } from "./loading";
import { useUploadLimit } from "./server-settings";
import { UploadQueue } from "./upload-queue";
import type { UploadTree } from "./selection";
import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { api, request, expired, base, describe } from "./api";
import { formatSize } from "./files";
type Job = {
  id: string;
  source: string;
  dest: string;
  offset: number;
  size: number;
  status: string;
  version: string;
};
type TransferPage = {
  jobs: Job[];
  completed: number;
  page: number;
  pages: number;
};

// Fetch only reports completed chunks. Show actual browser upload events between acknowledgements.
function sendChunk(
  path: string,
  blob: Blob,
  offset: number,
  signal: AbortSignal,
  progress: (bytes: number) => void,
) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    xhr.open("PATCH", base + path);
    xhr.setRequestHeader("X-Pantry", "1");
    xhr.setRequestHeader("Content-Type", "application/offset+octet-stream");
    xhr.setRequestHeader("Upload-Offset", String(offset));
    xhr.upload.onprogress = (e) => progress(offset + e.loaded);
    xhr.onload = () => {
      if (xhr.status === 401) expired();
      if (
        xhr.status === 204 &&
        Number(xhr.getResponseHeader("Upload-Offset")) === offset + blob.size
      )
        resolve();
      else reject(new Error("Upload interrupted. Check Transfers to resume."));
    };
    xhr.onerror = () =>
      reject(new Error("Connection interrupted. Resume in Transfers."));
    xhr.onabort = () => reject(new DOMException("Paused", "AbortError"));
    xhr.onloadend = () => signal.removeEventListener("abort", abort);
    signal.addEventListener("abort", abort, { once: true });
    xhr.send(blob);
  });
}
const copying = (j: Job) => j.status === "running" || j.status === "queued";

type UploadItem = {
  key: string;
  name: string;
  dest: string;
  size: number;
  bytes: number;
  started: boolean;
  job?: Job;
  done?: boolean;
};

function TransferGroup({
  title,
  count,
  pager,
  children,
}: {
  title: string;
  count: number;
  pager?: ReactNode;
  children: () => ReactNode;
}) {
  const [expanded, setExpanded] = useState(true);
  const Chevron = expanded ? ChevronDown : ChevronRight;
  return (
    <tbody aria-label={title}>
      <tr className="transfer-heading">
        <th colSpan={4} scope="rowgroup">
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              <Chevron width={17} height={17} />
              {title}
              <span className="count">{count}</span>
            </button>
            {expanded && pager}
          </div>
        </th>
      </tr>
      {expanded && children()}
    </tbody>
  );
}

function Destination({ dest, copy }: { dest: string; copy?: boolean }) {
  const Icon = copy ? Copy : Upload;
  const name = dest.split("/").at(-1)!;
  return (
    <td>
      <div className="flex items-center gap-3">
        <Icon className="shrink-0" width={20} height={20} />
        <div className="min-w-0">
          <strong className="block truncate" title={name}>
            {name}
          </strong>
          <small className="block truncate" title={dest}>
            {dest.slice(0, -name.length)}
          </small>
        </div>
      </div>
    </td>
  );
}

// Keep hundreds of waiting rows out of the render work for each XHR event.
const WaitingUpload = memo(function WaitingUpload({
  item,
  cancel,
}: {
  item: UploadItem;
  cancel: (key: string) => void;
}) {
  const status = item.started ? "Starting" : "Pending";
  return (
    <tr data-state={status}>
      <Destination dest={item.dest} />
      <td>
        <span className="job-state">
          <Clock width={15} height={15} />
          {status}
        </span>
      </td>
      <td>
        <small>{formatSize(item.size)}</small>
      </td>
      <td>
        <div className="job-actions">
          {!item.started && (
            <button
              type="button"
              className="tool"
              title="Cancel"
              aria-label={"Cancel " + item.name}
              onClick={() => cancel(item.key)}
            >
              <Close />
            </button>
          )}
        </div>
      </td>
    </tr>
  );
});

// Only active files need to redraw between server snapshots.
const JobRow = memo(function JobRow({
  job: j,
  active,
  upload,
  dismiss,
}: {
  job: Job;
  active: boolean;
  upload?: { original?: File; pause: () => void; resume: (file: File) => void };
  dismiss: (job: Job) => void;
}) {
  const done = j.status === "done",
    sending = active && j.status === "upload",
    failed = j.status === "failed";
  const offset = j.offset;
  const percent = j.size || done ? progress(offset, j.size, done) : undefined;
  const name = j.dest.split("/").at(-1)!;

  const status = done
    ? "Completed"
    : failed
      ? "Failed"
      : sending
        ? "Uploading"
        : j.status === "running"
          ? "Copying"
          : j.status === "queued"
            ? "Pending"
            : "Paused";

  return (
    <tr data-state={status}>
      <Destination dest={j.dest} copy={!!j.source} />
      <td>
        <span className="job-state">
          {done && <Check width={15} height={15} />}
          {status}
        </span>
      </td>
      <td>
        <div className="progress-caption">
          <small>
            {formatSize(offset)}
            {j.size > 0 && " / " + formatSize(j.size)}
          </small>
          <b>{percent !== undefined && percent + "%"}</b>
        </div>
        <div
          className="bar"
          role="progressbar"
          data-indeterminate={(percent === undefined && active) || undefined}
          aria-label={name}
          aria-valuenow={percent}
        >
          <span
            style={{
              transform:
                "scaleX(" +
                (done
                  ? 1
                  : j.size
                    ? Math.min(0.995, offset / j.size)
                    : active
                      ? 0.32
                      : 0) +
                ")",
            }}
          />
        </div>
      </td>
      <td>
        <div className="job-actions">
          {upload &&
            (sending ? (
              <button
                className="tool"
                aria-label={"Pause " + name}
                title="Pause"
                onClick={upload.pause}
              >
                <Pause />
              </button>
            ) : upload.original ? (
              <button
                className="tool"
                aria-label={"Resume " + name}
                title="Resume"
                onClick={() => upload.resume(upload.original!)}
              >
                <Play />
              </button>
            ) : (
              <label className="tool" title="Resume with original file">
                <Play />
                <input
                  type="file"
                  className="sr-only"
                  aria-label={"Resume " + name + " with original file"}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) upload.resume(f);
                    e.target.value = "";
                  }}
                />
              </label>
            ))}
          <button
            className="tool"
            title={done || failed ? "Dismiss" : "Cancel"}
            aria-label={(done || failed ? "Dismiss " : "Cancel ") + name}
            onClick={() => void dismiss(j)}
          >
            <Close />
          </button>
        </div>
      </td>
    </tr>
  );
});

function Ring({
  name,
  percent,
  large = false,
}: {
  name: string;
  percent: number;
  large?: boolean;
}) {
  return (
    <span
      className="upload-ring"
      role="progressbar"
      aria-label={name}
      aria-valuenow={percent}
      data-done={percent === 100 || undefined}
    >
      <svg
        viewBox="0 0 32 32"
        width={large ? 32 : 20}
        height={large ? 32 : 20}
        fill="none"
        strokeWidth="3"
        aria-hidden="true"
      >
        <circle cx="16" cy="16" r="14" stroke="var(--stroke)" />
        <circle
          cx="16"
          cy="16"
          r="14"
          stroke="currentColor"
          pathLength="100"
          strokeDasharray="100"
          strokeDashoffset={100 - percent}
          transform="rotate(-90 16 16)"
        />
      </svg>
      {large ? (
        <Upload width={16} height={16} />
      ) : (
        percent === 100 && <Check width={13} height={13} />
      )}
    </span>
  );
}

// Keep finished files in the total until the queue drains. Only a server
// acknowledgement can advance a ring to 100%, even after XHR sent every byte.
function progress(bytes: number, size: number, done = false) {
  return done ? 100 : size ? Math.min(99, Math.floor((100 * bytes) / size)) : 0;
}

function UploadToast({ items }: { items: UploadItem[] }) {
  const [expanded, setExpanded] = useState(false);
  const visible = useDelayed(true);
  if (!visible) return null;
  const multiple = items.length > 1;
  const total = items.reduce((sum, item) => sum + item.size, 0);
  const bytes = items.reduce((sum, item) => sum + item.bytes, 0);
  const percent = progress(bytes, total);
  const title = multiple
    ? "Uploading " + items.length + " files"
    : "Uploading ‘" + items[0].name + "’";
  return (
    <section className="upload-toast" aria-label="Upload progress">
      {multiple && expanded && (
        <ul aria-label="Files">
          {items.map((item) => {
            const value = progress(item.bytes, item.size, item.done);
            return (
              <li key={item.key}>
                <Ring name={item.name} percent={value} />
                <bdi className="truncate" title={item.name}>
                  {item.name}
                </bdi>
                <small>
                  {item.done ? "Done" : item.started ? value + "%" : "Queued"}
                </small>
              </li>
            );
          })}
        </ul>
      )}
      <div className="upload-total">
        <Ring name="Total upload" percent={percent} large />
        {multiple ? (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {title}
            {expanded ? (
              <ChevronDown width={18} height={18} />
            ) : (
              <ChevronUp width={18} height={18} />
            )}
          </button>
        ) : (
          <span className="flex min-w-0" title={title} role="status">
            Uploading ‘<bdi className="truncate">{items[0].name}</bdi>’
          </span>
        )}
        <small>{percent}%</small>
      </div>
    </section>
  );
}

export function useTransfers(
  show: boolean,
  initialLimit: number,
  settingsOpen: boolean,
  reload: () => void,
  notify: (message: string, failed?: boolean) => void,
) {
  const [listing, setListing] = useState<TransferPage>();
  const jobs = listing?.jobs;
  const requestedPage = useRef(0);
  const [changingPage, setChangingPage] = useState(false);
  const [queue, setQueue] = useState<UploadItem[]>([]);
  const { limit, changeLimit } = useUploadLimit(
    initialLimit,
    settingsOpen,
    queue.some((item) => !item.started),
  );
  const [scheduler] = useState(() => new UploadQueue(initialLimit));
  useEffect(() => scheduler.setLimit(limit), [scheduler, limit]);
  const cancelPending = useCallback(
    (key: string) => {
      // The sender may already have taken the file since this row was drawn.
      if (!scheduler.cancel(key)) return;
      setQueue((prev) => {
        const next = prev.filter((item) => item.key !== key);
        return next.some((item) => !item.done) ? next : [];
      });
    },
    [scheduler],
  );
  const controllers = useRef(new Map<string, AbortController>());
  const originals = useRef(new Map<string, File>());
  const sequence = useRef(0);
  const [session] = useState(() => new AbortController());
  const [problem, setProblem] = useState("");
  const fail = useCallback(
    (e: unknown) => {
      if (e instanceof DOMException && e.name === "AbortError") return;
      setProblem(describe(e));
      notify(describe(e), true);
    },
    [notify],
  );
  const update = useCallback(async () => {
    const serial = ++sequence.current;
    try {
      const data = await api<TransferPage>(
        "transfers?page=" + requestedPage.current,
        undefined,
        session.signal,
      );
      if (serial === sequence.current) {
        requestedPage.current = data.page;
        setListing(data);
        setProblem("");
      }
      return data.jobs;
    } finally {
      if (serial === sequence.current) setChangingPage(false);
    }
  }, [session]);
  function changePage(page: number) {
    requestedPage.current = page;
    setChangingPage(true);
    void update().catch(fail);
  }
  const refresh = useEffectEvent(async () => {
    try {
      const data = await update();
      if (jobs?.some(copying) && !data.some(copying)) reload();
    } catch (e) {
      fail(e);
    }
  });
  const pollCopies = jobs?.some(copying) ?? false;
  useEffect(() => {
    const active = controllers.current;
    return () => {
      scheduler.clear();
      session.abort();
      for (const ctl of active.values()) ctl.abort();
    };
  }, [session, scheduler]);
  useEffect(() => {
    void refresh();
  }, [show]);
  useEffect(() => {
    if (!pollCopies) return;
    let cancelled = false;
    const poll = async () => {
      await refresh();
      if (!cancelled) timer = setTimeout(poll, 400);
    };
    let timer = setTimeout(poll, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [pollCopies]);
  async function upload(key: string, file: File, dest: string, job?: Job) {
    const version = file.lastModified + "-" + file.size;
    if (
      job &&
      (job.version !== version || file.name !== job.dest.split("/").at(-1))
    )
      throw new Error("Choose the original file to resume.");
    const id =
      job?.id ??
      (
        await api<{ id: string }>(
          "transfers",
          {
            dest,
            size: file.size,
            version,
          },
          session.signal,
        )
      ).id;
    const path = "transfers/" + id;
    session.signal.throwIfAborted();
    if (controllers.current.has(id))
      throw new DOMException("Already uploading", "AbortError");
    const ctl = new AbortController();
    controllers.current.set(id, ctl);
    originals.current.set(id, file);
    const transfer = job ?? {
      id,
      dest,
      version,
      status: "upload",
      source: "",
      size: file.size,
      offset: 0,
    };
    function report(bytes: number) {
      setQueue((prev) =>
        prev.map((item) =>
          item.key === key ? { ...item, job: transfer, bytes } : item,
        ),
      );
    }
    report(job?.offset ?? 0);
    let updated: Job[];
    try {
      let offset = job
        ? Number(
            (
              await request(path, { method: "HEAD", signal: ctl.signal })
            ).headers.get("upload-offset"),
          )
        : 0;
      while (offset < file.size) {
        const end = Math.min(offset + 4 * 1024 * 1024, file.size);
        await sendChunk(
          path,
          file.slice(offset, end),
          offset,
          ctl.signal,
          report,
        );
        offset = end;
        report(offset);
      }
      originals.current.delete(id);
      reload();
    } finally {
      controllers.current.delete(id);
      updated = await update();
    }
    return (
      updated
        .find((j) => j.id === id)
        ?.dest.split("/")
        .at(-1) ?? file.name
    );
  }
  function send(files: { file: File; dest: string; job?: Job }[]) {
    if (session.signal.aborted) return;
    const batch = files.map(({ file, dest, job }) => ({
      key: crypto.randomUUID(),
      name: file.name,
      dest,
      size: file.size,
      bytes: job?.offset ?? 0,
      job,
      started: false,
    }));
    setQueue((prev) => [...prev, ...batch]);
    let complete = 0;
    const total = files.length;
    for (const [i, { file, dest, job }] of files.entries()) {
      const { key } = batch[i];
      scheduler.add(key, async () => {
        setQueue((prev) =>
          prev.map((item) =>
            item.key === key ? { ...item, started: true } : item,
          ),
        );
        let saved: string | undefined;
        try {
          saved = await upload(key, file, dest, job);
          if (++complete === total)
            notify("Uploaded " + (total === 1 ? saved : total + " files"));
        } catch (e) {
          fail(e);
        }
        setQueue((prev) => {
          const next = saved
            ? prev.map((item) =>
                item.key === key
                  ? { ...item, name: saved, bytes: item.size, done: true }
                  : item,
              )
            : prev.filter((item) => item.key !== key);
          return next.some((item) => !item.done) ? next : [];
        });
      });
    }
  }
  async function start(tree: UploadTree, folder: string) {
    const { folders, files } = tree;
    try {
      for (const path of folders) {
        await api(
          "files",
          { action: "mkdir", path: folder + "/" + path },
          session.signal,
        );
      }
    } catch (e) {
      fail(e);
      reload();
      return;
    }
    if (folders.length) reload();

    // A new drop must never append to a paused upload with the same name.
    // Only the explicit Resume action supplies an existing job.
    send(
      files.map(({ file, parent }) => ({
        file,
        dest: [folder, parent, file.name].filter(Boolean).join("/"),
      })),
    );
  }
  async function copy(source: string, dest: string) {
    await api("transfers", { source, dest }, session.signal);
    await update();
  }
  const dismiss = useCallback(
    async (j: Job) => {
      controllers.current.get(j.id)?.abort();
      try {
        await request("transfers/" + j.id, {
          method: "DELETE",
          signal: session.signal,
        });
        originals.current.delete(j.id);
        await update();
      } catch (e) {
        fail(e);
      }
    },
    [session, update, fail],
  );
  const groups: Record<
    "Active" | "Pending" | "Paused" | "Failed" | "Completed",
    (Job | UploadItem)[]
  > = {
    Active: [],
    Pending: [],
    Paused: [],
    Failed: [],
    Completed: [],
  };
  // An upload can start between server snapshots. Use its local identity
  // until the server confirms the final name and status.
  const local = new Set(
    queue.filter((item) => !item.done).map((item) => item.job?.id),
  );
  const completed = new Set<string>();
  for (const j of jobs ?? []) {
    if (j.status === "upload" && local.has(j.id)) continue;
    if (j.status === "done") {
      groups.Completed.push(j);
      completed.add(j.id);
    } else if (j.status === "failed") groups.Failed.push(j);
    else if (j.status === "queued") groups.Pending.push(j);
    else if (j.status === "running") groups.Active.push(j);
    else groups.Paused.push(j);
  }
  // The server lists newest first, but the copy worker takes the oldest first.
  groups.Pending.reverse();
  for (const item of queue) {
    if (item.done) continue;
    if (!item.started) groups.Pending.push(item);
    else if (!item.job) groups.Active.push(item);
    else if (!completed.has(item.job.id))
      groups.Active.push({ ...item.job, offset: item.bytes });
  }
  const active = groups.Active.length;
  const sections = Object.entries(groups).filter(([, rows]) => rows.length);
  const count = (title: string, rows: (Job | UploadItem)[]) =>
    title === "Completed" ? listing!.completed : rows.length;
  const pager = listing && listing.pages > 1 && (
    <div className="history-pages flex items-center gap-1">
      {changingPage && <Loading>Loading…</Loading>}
      <button
        className="tool"
        aria-label="Previous completed page"
        disabled={changingPage || !listing.page}
        onClick={() => changePage(listing.page - 1)}
      >
        <ChevronLeft width={17} height={17} />
      </button>
      <span>
        {listing.page + 1} / {listing.pages}
      </span>
      <button
        className="tool"
        aria-label="Next completed page"
        disabled={changingPage || listing.page + 1 >= listing.pages}
        onClick={() => changePage(listing.page + 1)}
      >
        <ChevronRight width={17} height={17} />
      </button>
    </div>
  );
  const summary = jobs && (
    <span className="transfer-summary muted text-sm">
      {sections
        .map(([title, rows]) => count(title, rows) + " " + title.toLowerCase())
        .join(" · ")}
    </span>
  );
  const panel = (
    <>
      {problem && <p role="alert">{problem}</p>}
      {!jobs ? (
        !problem && <Loading>Loading transfers…</Loading>
      ) : !sections.length ? (
        <div className="empty flex flex-col gap-3 items-center justify-center">
          <Upload width={32} height={32} />
          <h2>No transfers yet</h2>
          <p>Uploads and copies will appear here.</p>
        </div>
      ) : (
        <table className="transfers" aria-label="Transfers">
          <thead>
            <tr>
              <th>Destination</th>
              <th>Status</th>
              <th>Progress</th>
              <th>Actions</th>
            </tr>
          </thead>
          {sections.map(([title, rows]) => (
            <TransferGroup
              key={title}
              title={title}
              count={count(title, rows)}
              pager={title === "Completed" ? pager : null}
            >
              {() =>
                rows.map((j) => {
                  if ("key" in j)
                    return (
                      <WaitingUpload
                        key={j.key}
                        item={j}
                        cancel={cancelPending}
                      />
                    );
                  return (
                    <JobRow
                      key={j.id}
                      job={j}
                      active={title === "Active"}
                      dismiss={dismiss}
                      upload={
                        j.status === "upload"
                          ? {
                              original: originals.current.get(j.id),
                              pause: () =>
                                controllers.current.get(j.id)?.abort(),
                              resume: (file) =>
                                send([{ file, dest: j.dest, job: j }]),
                            }
                          : undefined
                      }
                    />
                  );
                })
              }
            </TransferGroup>
          ))}
        </table>
      )}
    </>
  );
  const toast = queue.length ? <UploadToast items={queue} /> : null;
  return { panel, active, summary, start, copy, toast, limit, changeLimit };
}
