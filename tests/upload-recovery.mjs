import assert from "node:assert/strict";
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { Database } from "bun:sqlite";
import { start, stop, dir } from "./fixture.mjs";

export async function uploadRecovery({
  p,
  call,
  click,
  btn,
  chooseFiles,
  myFiles,
}) {
  const block = 4 * 1024 * 1024;
  const checkpoint = 16 * block;
  // Dropping the response to a create must not leave a second transfer.
  const begin = {
    dest: "media/Retry.txt",
    size: 4,
    uploadKey: crypto.randomUUID(),
  };
  const first = await call(p, "transfers", "POST", begin);
  const retry = await call(p, "transfers", "POST", begin);
  assert.equal(first.data.id, retry.data.id);
  const path = "transfers/" + first.data.id;
  const append = (offset, body) =>
    call(p, path, "PATCH", body, {
      "Content-Type": "application/offset+octet-stream",
      "Upload-Offset": String(offset),
      "Upload-Mode": "buffered",
    });
  assert.equal((await append(0, "ab")).status, 204);
  assert.equal((await append(0, "ab")).status, 409);
  assert.equal((await call(p, path, "HEAD")).offset, "2");
  await stop();
  await start(false);
  assert.equal((await call(p, path, "HEAD")).offset, "0");
  assert.equal((await append(0, "data")).status, 204);
  assert.equal(readFileSync(dir + "/media/Retry.txt", "utf8"), "data");
  // An empty upload is already published by the time POST returns. A
  // deliberate second drop gets a copy, but retrying either must not.
  const empty = { ...begin, size: 0 };
  const copy = await call(p, "transfers", "POST", empty);
  assert.equal(copy.status, 200);
  assert.notEqual(copy.data.id, first.data.id);
  assert.equal(
    (await call(p, "transfers", "POST", empty)).data.id,
    copy.data.id,
  );
  assert.equal(readFileSync(dir + "/media/Retry (copy).txt").length, 0);
  assert(!existsSync(dir + "/media/Retry (copy 2).txt"));

  // Hold the first *response* after the server writes the bytes. The next
  // request must arrive while the browser is still waiting for that response.
  const cdp = await p.context().newCDPSession(p);
  const responses = [];
  const twoChunks = Promise.withResolvers();
  await cdp.send("Fetch.enable", {
    patterns: [
      { urlPattern: "*/api/v1/transfers/*", requestStage: "Response" },
    ],
  });
  cdp.on("Fetch.requestPaused", (e) => {
    if (e.request.method !== "PATCH")
      return void cdp.send("Fetch.continueRequest", { requestId: e.requestId });
    responses.push(e.responseStatusCode);
    if (responses.length === 2) twoChunks.resolve();
  });
  const part = Buffer.alloc(3 * block, 42);
  try {
    await chooseFiles.setInputFiles({
      name: "Pipeline.bin",
      mimeType: "application/octet-stream",
      buffer: part,
    });
    await Promise.race([
      twoChunks.promise,
      Bun.sleep(4500).then(() => {
        throw Error(
          "Expected two overlapping chunks, received " +
            JSON.stringify(responses),
        );
      }),
    ]);
    assert.deepEqual(responses, [204, 204]);
  } finally {
    await cdp.send("Fetch.disable");
    await cdp.detach();
  }
  await p.getByText("Uploaded Pipeline.bin", { exact: true }).waitFor();
  assert(readFileSync(dir + "/media/Pipeline.bin").equals(part));

  // Test in a single-file queue so the second file must wait through downtime.
  assert.equal((await call(p, "server-settings")).data.concurrentUploads, 1);
  const name = "Checkpoint.bin";
  const bytes = Buffer.alloc(checkpoint + 3 * block + 23);
  for (let i = 0; i * block < bytes.length; i++)
    bytes.fill(i + 1, i * block, Math.min((i + 1) * block, bytes.length));
  writeFileSync(dir + "/" + name, bytes);
  writeFileSync(dir + "/Next.txt", "next");
  const ready = Promise.withResolvers();
  const drop = Promise.withResolvers();
  let outage = false,
    disconnected = false;
  const recoveredOffsets = [];
  const creates = [];
  let headCount = 0,
    lostFinal = false,
    lostCreate = false,
    lostHistory = false;
  const intercept = async (route) => {
    const req = route.request();
    if (req.method() === "GET" && lostCreate && !lostHistory) {
      lostHistory = true;
      return route.abort("connectionreset");
    }
    if (req.method() === "POST") {
      const dest = req.postDataJSON().dest;
      creates.push(dest);
      if (dest === "media/Next.txt" && !lostCreate) {
        lostCreate = true;
        const response = await route.fetch();
        assert.equal(response.status(), 200);
        return route.abort("connectionreset");
      }
    }
    if (req.method() === "HEAD") headCount++;
    if (req.method() === "PATCH") {
      const offset = Number(req.headers()["upload-offset"]);
      if (offset === checkpoint + block && !disconnected) {
        disconnected = true;
        ready.resolve();
        await drop.promise;
        return route.abort("connectionreset").catch(() => {});
      }
      if (disconnected && !outage) recoveredOffsets.push(offset);
      if (offset === checkpoint + 3 * block && !lostFinal) {
        lostFinal = true;
        const response = await route.fetch();
        assert.equal(response.status(), 204);
        return route.abort("connectionreset");
      }
    }
    return route.continue().catch(() => {});
  };
  const filter = "**/api/v1/transfers**";
  await p.route(filter, intercept);
  try {
    await chooseFiles.setInputFiles([dir + "/" + name, dir + "/Next.txt"]);
    await click("Transfers");
    await btn("Pause " + name).waitFor();
    await Promise.race([
      ready.promise,
      Bun.sleep(12000).then(() => {
        throw Error("Upload stalled before checkpoint");
      }),
    ]);
    const db = new Database(dir + "/data/pantry.db", { readonly: true });
    const saved = db
      .query("SELECT offset,status FROM transfers WHERE dest=?")
      .get("media/" + name);
    db.close();
    assert.equal(saved.offset, checkpoint);
    assert.equal(saved.status, "upload");
    assert(!existsSync(dir + "/media/" + name));
    outage = true;
    await stop();
    try {
      drop.resolve();
      await p.getByText("Reconnecting…", { exact: true }).first().waitFor();
      await btn("Cancel Next.txt").waitFor();
      await p.waitForFunction(
        () => document.querySelector('[aria-label="Upload progress"]') !== null,
      );
      await Bun.sleep(1400);
      assert(headCount > 0);
      assert.deepEqual(creates, ["media/" + name]);
    } finally {
      await start(false);
      outage = false;
    }
    await btn("Dismiss " + name).waitFor({ timeout: 15000 });
    await btn("Dismiss Next.txt").waitFor({ timeout: 15000 });
    assert.equal(recoveredOffsets[0], checkpoint);
    assert(lostFinal && lostCreate && lostHistory);
    assert(readFileSync(dir + "/media/" + name).equals(bytes));
    assert.equal(readFileSync(dir + "/media/Next.txt", "utf8"), "next");
    assert.equal(
      (await call(p, "transfers")).data.filter(
        (t) => t.dest === "media/Next.txt",
      ).length,
      1,
    );
    assert(!existsSync(dir + "/media/Checkpoint (copy).bin"));
    await p
      .getByText("Reconnecting…", { exact: true })
      .first()
      .waitFor({ state: "detached" });
    await myFiles.click();
    await btn("Open Bakery.json").waitFor();
  } finally {
    drop.resolve();
    await p.unroute(filter, intercept);
  }

  // Stopping a transfer while the connection is down also stops its timer.
  const reconnecting = p.getByText("Reconnecting…", { exact: true }).first();
  const tiny = (name) => ({
    name,
    mimeType: "text/plain",
    buffer: Buffer.from("data"),
  });
  let starting = false;
  const requests = [];
  const offline = (route) => {
    const method = route.request().method();
    if (
      method === "PATCH" ||
      method === "HEAD" ||
      (starting && method === "POST")
    ) {
      requests.push(method);
      return route.fulfill({ status: 503 });
    }
    return route.continue();
  };
  await p.route(filter, offline);
  try {
    await chooseFiles.setInputFiles(tiny("Offline.txt"));
    await click("Transfers");
    await reconnecting.waitFor();
    await click("Pause Offline.txt");
    await btn("Resume Offline.txt").waitFor();
    await reconnecting.waitFor({ state: "detached" });
    await click("Cancel Offline.txt");
    await btn("Resume Offline.txt").waitFor({ state: "detached" });
    await myFiles.click();
    await btn("Open Bakery.json").waitFor();

    starting = true;
    await chooseFiles.setInputFiles(tiny("Starting.txt"));
    await click("Transfers");
    await reconnecting.waitFor();
    await click("Cancel Starting.txt");
    await reconnecting.waitFor({ state: "detached" });
    await btn("Cancel Starting.txt").waitFor({ state: "detached" });
    const stopped = requests.length;
    await Bun.sleep(1200);
    assert.equal(requests.length, stopped);
    assert(!existsSync(dir + "/media/Offline.txt"));
    assert(!existsSync(dir + "/media/Starting.txt"));
    await myFiles.click();
    await btn("Open Bakery.json").waitFor();
  } finally {
    await p.unroute(filter, offline);
  }
  console.log(
    "Upload pipelining, checkpoints, reconnect, lost responses and stopping retries passed",
  );
}
