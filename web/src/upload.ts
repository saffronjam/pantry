import { base, expired, request, RequestError } from "./api";
import type { UploadQueue } from "./upload-queue";

const chunk = 4 * 1024 * 1024;

// The browser can finish sending a body before the server has committed it.
// Only a matching offset in the response confirms the write.
function send(
  path: string,
  file: File,
  start: number,
  end: number,
  signal: AbortSignal,
  report: (offset: number) => void,
) {
  const sent = Promise.withResolvers<void>();
  const result = new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    xhr.open("PATCH", base + path);
    xhr.timeout = 120000;
    xhr.setRequestHeader("X-Pantry", "1");
    xhr.setRequestHeader("Content-Type", "application/offset+octet-stream");
    xhr.setRequestHeader("Upload-Offset", String(start));
    xhr.setRequestHeader("Upload-Mode", "buffered");
    xhr.upload.onprogress = (e) => report(start + e.loaded);
    xhr.upload.onload = () => sent.resolve();
    xhr.onload = () => {
      if (xhr.status === 401) expired();
      if (
        xhr.status === 204 &&
        xhr.getResponseHeader("Upload-Offset") === String(end)
      )
        resolve();
      else
        reject(
          new RequestError(
            xhr.status,
            "Upload interrupted. Check Transfers to resume.",
          ),
        );
    };
    xhr.onerror = xhr.ontimeout = () =>
      reject(new RequestError(0, "Connection interrupted."));
    xhr.onabort = () => reject(signal.reason);
    xhr.onloadend = () => {
      signal.removeEventListener("abort", abort);
    };
    signal.addEventListener("abort", abort, { once: true });
    xhr.send(file.slice(start, end));
  });
  // An error may arrive before the upload event or while the previous
  // request is still in flight. Collect it now and check results in order.
  const confirmed = result.catch((error: unknown) => error);
  return { sent: Promise.race([sent.promise, confirmed]), confirmed };
}

async function resumeOffset(path: string, file: File, signal: AbortSignal) {
  const res = await request(path, {
    method: "HEAD",
    signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
  });
  const header = res.headers.get("upload-offset");
  const offset = Number(header);
  if (
    !header ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > file.size ||
    res.headers.get("upload-length") !== String(file.size)
  )
    throw new Error("Invalid resume offset.");
  return offset;
}

export async function sendFile(
  queue: UploadQueue,
  path: string,
  file: File,
  initial: number | undefined,
  signal: AbortSignal,
  report: (offset: number) => void,
) {
  let offset = initial;
  let sequential = false;
  while (offset !== file.size) {
    try {
      offset = await queue.retry(signal, async (retry) => {
        const controller = new AbortController();
        const active = AbortSignal.any([signal, controller.signal]);
        let next =
          retry || offset === undefined
            ? await resumeOffset(path, file, signal)
            : offset;
        report(next);
        // Keep at most one body ahead of the last acknowledgement. On
        // recovery, confirm one write before letting the queue start again.
        let previous: ReturnType<typeof send> | undefined;
        try {
          while (next < file.size && (retry || !queue.suspended)) {
            active.throwIfAborted();
            const end = Math.min(next + chunk, file.size);
            const current = send(path, file, next, end, active, report);
            if (previous) {
              const error = await previous.confirmed;
              if (error) throw error;
            }
            const failure = await current.sent;
            if (failure) throw failure;
            previous = current;
            next = end;
            if (retry || sequential) break;
          }
          const error = await previous?.confirmed;
          if (error) throw error;
          return next;
        } finally {
          controller.abort();
        }
      });
    } catch (e) {
      // A proxy can deliver two requests out of order. Re-read the actual
      // offset and finish this file serially, never overwrite a stale offset.
      if (!(e instanceof RequestError && e.status === 409) || sequential)
        throw e;
      sequential = true;
      offset = undefined;
    }
  }
}
