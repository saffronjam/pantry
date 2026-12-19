import type { UploadTree } from "./selection";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { api, request, expired, base, describe, type Me } from "./api";
import { formatSize, type Entry } from "./files";
import { Modal } from "./controls";
type Job = {
  id: string;
  source: string;
  dest: string;
  offset: number;
  size: number;
  status: string;
  version: string;
};
export type Destination = {
  group?: Entry[];
  item: Entry;
  mode: "copy" | "move";
};
export function ChooseDestination({
  job,
  me,
  close,
  submit,
}: {
  job: Destination;
  me: Me;
  close: () => void;
  submit: (dest: string) => void;
}) {
  const options = me.locations.filter(
    (r) =>
      r.access === "write" &&
      (job.mode === "copy" || r.id === job.item.parent.split("/")[0]),
  );
  const [root, setRoot] = useState(options[0]?.id);
  const [path, setPath] = useState(job.group ? "" : job.item.name);
  return (
    <Modal title={job.mode === "copy" ? "Copy to" : "Move to"} close={close}>
      {root ? (
        <form
          className="account-panel"
          onSubmit={(e) => {
            e.preventDefault();
            submit(path ? root + "/" + path : root);
          }}
        >
          <label>
            Location
            <select value={root} onChange={(e) => setRoot(e.target.value)}>
              {options.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {job.group ? "Destination folder" : "Destination including name"}
            <input
              required={!job.group}
              value={path}
              onChange={(e) => setPath(e.target.value)}
            />
          </label>
          <p className="muted">
            {job.group
              ? "Leave blank to use the location root."
              : "Use an existing folder, for example Photos/Summer/" +
                job.item.name}
          </p>
          <button className="primary">
            {job.mode === "copy" ? "Copy" : "Move"}
          </button>
        </form>
      ) : (
        <p>No writable location.</p>
      )}
    </Modal>
  );
}

import { Upload, Copy, Pause, Play, Check, Close } from "pixelarticons/react";
import { Loading } from "./loading";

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

export function useTransfers(
  show: boolean,
  reload: () => void,
  notify: (message: string) => void,
) {
  const [jobs, setJobs] = useState<Job[]>();
  const [sent, setSent] = useState<Record<string, number>>({});
  const controllers = useRef(new Map<string, AbortController>());
  const originals = useRef(new Map<string, File>());
  const sequence = useRef(0);
  const [session] = useState(() => new AbortController());
  const [problem, setProblem] = useState("");
  const fail = (e: unknown) => {
    if (e instanceof DOMException && e.name === "AbortError") return;
    setProblem(describe(e));
    notify(describe(e));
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
  async function upload(file: File, dest: string, job?: Job) {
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
    if (controllers.current.has(id)) return;
    const ctl = new AbortController();
    controllers.current.set(id, ctl);
    originals.current.set(id, file);
    function report(n: number) {
      setSent((old) => ({ ...old, [id]: n }));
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
      setSent((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      await update();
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

    let complete = 0;
    for (const { file, parent } of files) {
      if (session.signal.aborted) return;
      try {
        const dest = [folder, parent, file.name].filter(Boolean).join("/");
        const prev = (await update()).find(
          (j) => j.dest === dest && j.status === "upload",
        );
        await upload(file, dest, prev);
        complete++;
      } catch (e) {
        fail(e);
      }
    }
    if (complete === files.length && complete)
      notify(
        "Uploaded " +
          (complete === 1 ? files[0].file.name : complete + " files"),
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
  const inFlight = (j: Job) => copying(j) || sent[j.id] !== undefined;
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
                sending = sent[j.id] !== undefined,
                failed = j.status === "failed";
              const offset = sent[j.id] ?? j.offset;
              const percent = done
                ? 100
                : j.size
                  ? Math.min(99, Math.floor((100 * offset) / j.size))
                  : undefined;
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
                void upload(file, j.dest, j).catch(fail);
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
  return { panel, active, summary, start, copy };
}
