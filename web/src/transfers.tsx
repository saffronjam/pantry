import {
  Upload,
  Copy,
  Pause,
  Play,
  Check,
  Close,
  ChevronUp,
  ChevronDown,
} from "pixelarticons/react";
import { Loading, useDelayed } from "./loading";
import type { UploadTree } from "./selection";
import { useEffect, useEffectEvent, useRef, useState } from "react";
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
  size: number;
  bytes: number;
  id?: string;
  done?: boolean;
};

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
                  {item.done ? "Done" : item.id ? value + "%" : "Queued"}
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
  reload: () => void,
  notify: (message: string, failed?: boolean) => void,
) {
  const [jobs, setJobs] = useState<Job[]>();
  const [queue, setQueue] = useState<UploadItem[]>([]);
  const sent = new Map(
    queue
      .filter((item) => item.id && !item.done)
      .map((item) => [item.id, item.bytes]),
  );
  const controllers = useRef(new Map<string, AbortController>());
  const originals = useRef(new Map<string, File>());
  const sequence = useRef(0);
  const [session] = useState(() => new AbortController());
  const [problem, setProblem] = useState("");
  const fail = (e: unknown) => {
    if (e instanceof DOMException && e.name === "AbortError") return;
    setProblem(describe(e));
    notify(describe(e), true);
  };
  const update = async () => {
    const serial = ++sequence.current;
    const data = await api<Job[]>("transfers", undefined, session.signal);
    if (serial === sequence.current) {
      setJobs(data);
      setProblem("");
    }
    return data;
  };
  const refresh = useEffectEvent(async () => {
    try {
      const data = await update();
      if (jobs?.some(copying) && !data.some(copying)) reload();
    } catch (e) {
      fail(e);
    }
  });
  const pending = jobs?.some(copying) ?? false;
  useEffect(() => {
    const active = controllers.current;
    return () => {
      session.abort();
      for (const ctl of active.values()) ctl.abort();
    };
  }, [session]);
  useEffect(() => {
    void refresh();
  }, [show]);
  useEffect(() => {
    if (!pending) return;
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
  }, [pending]);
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
    function report(bytes: number) {
      setQueue((prev) =>
        prev.map((item) => (item.key === key ? { ...item, id, bytes } : item)),
      );
    }
    report(job?.offset ?? 0);
    if (!job)
      setJobs((prev) => [
        {
          id,
          dest,
          size: file.size,
          offset: 0,
          version,
          status: "upload",
          source: "",
        },
        ...(prev ?? []).filter((j) => j.id !== id),
      ]);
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
  async function send(files: { file: File; dest: string; job?: Job }[]) {
    const batch = files.map(({ file, job }) => ({
      key: crypto.randomUUID(),
      name: file.name,
      size: file.size,
      bytes: job?.offset ?? 0,
    }));
    setQueue((prev) => [...prev, ...batch]);
    let complete = 0;
    let name = "";
    for (const [i, { file, dest, job }] of files.entries()) {
      if (session.signal.aborted) return;
      const { key } = batch[i];
      let saved: string | undefined;
      try {
        saved = await upload(key, file, dest, job);
        name = saved;
        complete++;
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
    }
    if (complete === files.length && complete)
      notify("Uploaded " + (complete === 1 ? name : complete + " files"));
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
    await send(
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
  async function dismiss(j: Job) {
    controllers.current.get(j.id)?.abort();
    originals.current.delete(j.id);
    await request("transfers/" + j.id, { method: "DELETE" });
    await update();
  }
  const inFlight = (j: Job) => copying(j) || sent.has(j.id);
  const rows = [...(jobs ?? [])].sort(
    (a, b) => Number(inFlight(b)) - Number(inFlight(a)),
  );
  const active = rows.filter(inFlight).length;
  const paused = rows.filter(
    (j) => j.status === "upload" && !inFlight(j),
  ).length;
  const summary = jobs && (
    <span className="muted text-sm">
      {active} active{paused > 0 && " · " + paused + " paused"} ·{" "}
      {jobs.filter((j) => j.status === "done").length} completed
    </span>
  );
  const panel = (
    <>
      {problem && <p role="alert">{problem}</p>}
      {!jobs ? (
        !problem && <Loading>Loading transfers…</Loading>
      ) : !jobs.length ? (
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
          <tbody>
            {rows.map((j) => {
              const done = j.status === "done",
                sending = sent.has(j.id),
                failed = j.status === "failed";
              const offset = sent.get(j.id) ?? j.offset;
              const percent =
                j.size || done ? progress(offset, j.size, done) : undefined;
              const name = j.dest.split("/").at(-1)!;
              const original = originals.current.get(j.id);
              const status = done
                ? "Completed"
                : failed
                  ? "Failed"
                  : sending
                    ? "Uploading"
                    : j.status === "running"
                      ? "Copying"
                      : j.status === "queued"
                        ? "Queued"
                        : "Paused";
              const Icon = j.source ? Copy : Upload;
              const resume = (file: File) =>
                void send([{ file, dest: j.dest, job: j }]);
              return (
                <tr key={j.id} data-state={status}>
                  <td>
                    <div className="flex items-center gap-3">
                      <Icon className="shrink-0" width={20} height={20} />
                      <div className="min-w-0">
                        <strong className="block truncate" title={name}>
                          {name}
                        </strong>
                        <small className="block truncate" title={j.dest}>
                          {j.dest.slice(0, -name.length)}
                        </small>
                      </div>
                    </div>
                  </td>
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
                      data-indeterminate={
                        (percent === undefined && inFlight(j)) || undefined
                      }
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
                                : 0.32) +
                            ")",
                        }}
                      />
                    </div>
                  </td>
                  <td>
                    <div className="job-actions">
                      {j.status === "upload" &&
                        (sending ? (
                          <button
                            className="tool"
                            aria-label={"Pause " + name}
                            title="Pause"
                            onClick={() =>
                              controllers.current.get(j.id)?.abort()
                            }
                          >
                            <Pause />
                          </button>
                        ) : original ? (
                          <button
                            className="tool"
                            aria-label={"Resume " + name}
                            title="Resume"
                            onClick={() => resume(original)}
                          >
                            <Play />
                          </button>
                        ) : (
                          <label
                            className="tool"
                            title="Resume with original file"
                          >
                            <Play />
                            <input
                              type="file"
                              className="sr-only"
                              aria-label={
                                "Resume " + name + " with original file"
                              }
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) resume(f);
                                e.target.value = "";
                              }}
                            />
                          </label>
                        ))}
                      <button
                        className="tool"
                        title={done || failed ? "Dismiss" : "Cancel"}
                        aria-label={
                          (done || failed ? "Dismiss " : "Cancel ") + name
                        }
                        onClick={() => void dismiss(j).catch(fail)}
                      >
                        <Close />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </>
  );
  const toast = queue.length ? <UploadToast items={queue} /> : null;
  return { panel, active, summary, start, copy, toast };
}
