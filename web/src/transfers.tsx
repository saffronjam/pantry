import { useEffect, useEffectEvent, useRef, useState } from "react";
import { api, request, describe, type Me } from "./api";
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
export type Destination = { item: Entry; mode: "copy" | "move" };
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
  const [path, setPath] = useState(job.item.name);
  return (
    <Modal title={job.mode === "copy" ? "Copy to" : "Move to"} close={close}>
      {root ? (
        <form
          className="account-panel"
          onSubmit={(e) => {
            e.preventDefault();
            submit(root + "/" + path);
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
            Destination including name
            <input
              required
              value={path}
              onChange={(e) => setPath(e.target.value)}
            />
          </label>
          <p className="muted">
            Use an existing folder, for example Photos/Summer/{job.item.name}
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
export function useTransfers(
  reload: () => void,
  notify: (message: string) => void,
) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [show, setShow] = useState(false);
  const [progress, setProgress] = useState("");
  const controllers = useRef(new Map<string, AbortController>());
  const [problem, setProblem] = useState("");
  const update = async () => {
    const data = await api<Job[]>("transfers");
    setJobs(data);
    return data;
  };
  const report = useEffectEvent((e: unknown) => fail(e));
  const refresh = useEffectEvent(reload);
  const fail = (e: unknown) => {
    setProblem(describe(e));
    notify(describe(e));
  };
  useEffect(() => {
    const active = controllers.current;
    return () => {
      for (const ctl of active.values()) ctl.abort();
    };
  }, []);
  useEffect(() => {
    if (show) void update().catch(report);
  }, [show]);
  const pending = jobs.some((j) => ["queued", "running"].includes(j.status));
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => {
      void update()
        .then((data) => {
          if (!data.some((j) => ["queued", "running"].includes(j.status)))
            refresh();
        })
        .catch(report);
    }, 1300);
    return () => clearInterval(timer);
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
        await api<{ id: string }>("transfers", {
          dest,
          size: file.size,
          version,
        })
      ).id;
    const path = "transfers/" + id;
    const ctl = new AbortController();
    if (controllers.current.has(id)) return;
    controllers.current.set(id, ctl);
    try {
      let offset = Number(
        (await request(path, { method: "HEAD" })).headers.get("upload-offset"),
      );
      while (offset < file.size) {
        setProgress(
          file.name + " · " + Math.floor((100 * offset) / file.size) + "%",
        );
        const end = Math.min(offset + 4 * 1024 * 1024, file.size);
        const res = await request(path, {
          method: "PATCH",
          signal: ctl.signal,
          body: file.slice(offset, end),
          headers: {
            "Content-Type": "application/offset+octet-stream",
            "Upload-Offset": String(offset),
          },
        });
        offset = Number(res.headers.get("upload-offset"));
        if (offset !== end) throw new Error("Upload interrupted");
        setJobs((prev) =>
          prev.map((j) => (j.id === id ? { ...j, offset } : j)),
        );
      }
      notify("Uploaded " + file.name);
      reload();
    } finally {
      controllers.current.delete(id);
      setProgress("");
      await update();
    }
  }
  async function start(files: File[], folder: string) {
    setProblem("");
    for (const file of files) {
      try {
        const dest = folder + "/" + file.name;
        const prev = (await update()).find(
          (j) => j.dest === dest && j.status === "upload",
        );
        await upload(file, dest, prev);
      } catch (e) {
        if (!(e instanceof DOMException && e.name === "AbortError")) fail(e);
      }
    }
  }
  async function copy(source: string, dest: string) {
    await api("transfers", { source, dest });
    await update();
    setShow(true);
  }
  const panel = show && (
    <Modal close={() => setShow(false)} title="Transfers">
      <div className="account-panel">
        {problem && <p role="alert">{problem}</p>}
        {!jobs.length && <p className="muted">No transfers yet.</p>}
        {jobs.map((j) => (
          <div key={j.id} className="account-row">
            <strong>{j.dest}</strong>
            <p>
              {j.status} · {formatSize(j.offset)}{" "}
              {j.size > 0 && " / " + formatSize(j.size)}
            </p>
            {j.status === "upload" &&
              (controllers.current.has(j.id) ? (
                <button
                  className="secondary"
                  onClick={() => controllers.current.get(j.id)?.abort()}
                >
                  Pause
                </button>
              ) : (
                <label className="plain">
                  Resume with original file
                  <input
                    type="file"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void upload(f, j.dest, j).catch(fail);
                    }}
                  />
                </label>
              ))}
            <button
              className="plain"
              onClick={async () => {
                controllers.current.get(j.id)?.abort();
                try {
                  await request("transfers/" + j.id, { method: "DELETE" });
                  await update();
                } catch (e) {
                  fail(e);
                }
              }}
            >
              {["done", "failed"].includes(j.status) ? "Dismiss" : "Cancel"}
            </button>
          </div>
        ))}
      </div>
    </Modal>
  );
  return { start, copy, panel, show: () => setShow(true), progress };
}
