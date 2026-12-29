import { expect, test } from "bun:test";
import { RequestError } from "./api";
import { UploadQueue } from "./upload-queue";

test("permanent upload failures leave the queue available", async () => {
  const changes: boolean[] = [];
  const queue = new UploadQueue(1, (offline) => changes.push(offline));
  const signal = new AbortController().signal;
  for (const status of [400, 401, 403, 404, 409, 413, 500, 507]) {
    const error = new RequestError(status, "Rejected");
    const attempt = queue.retry(signal, () => Promise.reject(error));
    await expect(attempt).rejects.toBe(error);
  }
  expect(changes).toEqual([]);
});

test("all disconnected uploads must recover or stop before the queue advances", async () => {
  const changes: boolean[] = [];
  const queue = new UploadQueue(2, (offline) => changes.push(offline));
  const first = new AbortController();
  const second = new AbortController();
  const fail = () => Promise.reject(new RequestError(503, "Offline"));
  const a = queue.retry(first.signal, fail).catch((e) => e);
  const b = queue.retry(second.signal, fail).catch((e) => e);
  await Promise.resolve();
  const started: string[] = [];
  queue.add("next", async () => {
    started.push("next");
  });
  queue.setLimit(3);
  first.abort();
  expect(await a).toBe(first.signal.reason);
  expect(started).toEqual([]);
  expect(changes).toEqual([true]);
  second.abort();
  expect(await b).toBe(second.signal.reason);
  expect(changes).toEqual([true, false]);
  expect(started).toEqual(["next"]);
});
