import { chromium } from "../web/node_modules/playwright-core/index.mjs";
import {
  utimesSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  copyFileSync,
  mkdtempSync,
  rmSync,
  truncateSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { Database } from "bun:sqlite";
const dir = mkdtempSync(tmpdir() + "/pantry-check-");
for (const name of ["media", "backups", "data"]) mkdirSync(dir + "/" + name);
const port = process.env.TEST_PORT || "43172";
const url = "http://localhost:" + port;
const config = dir + "/test.toml";
writeFileSync(
  config,
  readFileSync("dev.toml", "utf8")
    .replaceAll("ROOT", dir)
    .replaceAll("4174", port),
);
writeFileSync(
  dir + "/media/Bakery.json",
  JSON.stringify(
    {
      name: "Saffronbun",
      batches: Array.from({ length: 135 }, (_, i) => ({
        id: i,
        quantity: i + 1,
        name: "Buns",
      })),
    },
    null,
    2,
  ),
);
writeFileSync(
  dir + "/media/large.json",
  '{"rows":[' + '{"sample":true},'.repeat(3750000) + '0],"after":42}',
);
writeFileSync(dir + "/media/huge.json", '{"rows":[1,2],"large":"');
truncateSync(dir + "/media/huge.json", 3 * 1024 ** 3);
writeFileSync(
  dir + "/media/server.rs",
  'fn main() {\n    let port = 8080;\n    println!("Serving on {port}");\n}',
);
writeFileSync(dir + "/media/orders.csv", "label,count\nApple,10\n");
writeFileSync(dir + "/backups/test.txt", "backup contents");
symlinkSync(dir + "/data", dir + "/media/inaccessible");
for (const f of [
  "coast.mp4",
  "project.pdf",
  "afterglow.mp3",
  "alpine.jpg",
  "pines.jpg",
  "sky.jpg",
  "studio.jpg",
])
  copyFileSync("mock/assets/" + f, dir + "/media/" + f);
for (const name of ["Documents", "Music", "Photos", "Projects"])
  mkdirSync(dir + "/media/" + name);
const now = Date.now() / 1000;
for (const [i, name] of [
  "alpine.jpg",
  "afterglow.mp3",
  "Bakery.json",
  "coast.mp4",
  "project.pdf",
  "pines.jpg",
  "server.rs",
  "sky.jpg",
  "studio.jpg",
  "huge.json",
  "large.json",
  "orders.csv",
].entries()) {
  const time = now - i * 43200;
  utimesSync(dir + "/media/" + name, time, time);
}
let server;
async function start(fresh) {
  server = Bun.spawn(["target/debug/pantry"], {
    env: { ...process.env, PANTRY_CONFIG: config },
    stdout: "pipe",
    stderr: "inherit",
  });
  let out = "";
  for await (const b of server.stdout) {
    out += new TextDecoder().decode(b);
    if (out.includes("Pantry ready")) break;
  }
  assert(out.includes("Pantry ready"));
  const key = out.match(/minutes\): (\w+)/)?.[1];
  assert.equal(!!key, fresh);
  return key;
}
const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
});
const errors = [];
async function device() {
  const p = await browser.newPage({ viewport: { width: 1344, height: 824 } });
  p.on("pageerror", (e) => {
    errors.push(e);
    console.error(e.message);
  });
  p.setDefaultTimeout(7500);
  const c = await p.context().newCDPSession(p);
  await c.send("WebAuthn.enable");
  await c.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return p;
}
const p = await device();
const btn = (s, pg = p) => pg.getByRole("button", { name: s, exact: true });
const click = (s, pg = p) => btn(s, pg).click();
const shot = async (n) => {
  if (process.env.SHOTS)
    await p.screenshot({ path: process.env.SHOTS + "/" + n + ".png" });
};
const call = (pg, path, method = "GET", body, extra = {}) =>
  pg.evaluate(
    async ({ path, method, body, extra }) => {
      const r = await fetch("/api/v1/" + path, {
        method,
        headers: {
          "X-Pantry": "1",
          "Content-Type": "application/json",
          ...extra,
        },
        body:
          body == null
            ? undefined
            : typeof body === "string"
              ? body
              : JSON.stringify(body),
      });
      return {
        status: r.status,
        data: r.headers.get("content-type")?.includes("json")
          ? await r.json()
          : await r.text(),
        offset: r.headers.get("upload-offset"),
      };
    },
    { path, method, body, extra },
  );
try {
  const key = await start(true);
  await p.goto(url);
  await p.getByLabel("Username").waitFor();
  await shot("setup");
  for (const path of [
    "files?path=media",
    "content?path=media/server.rs",
    "transfers",
    "admin",
    "me",
    "thumbnail?path=media/alpine.jpg",
  ])
    assert.equal((await call(p, path)).status, 401);
  await p.getByLabel("First administrator enrollment key").fill(key);
  await p.getByLabel("Username").fill("alex");
  await p.getByLabel("Passkey name").fill("Desktop");
  await click("Create passkey");
  await btn("Sign in with passkey").waitFor();
  assert.equal((await call(p, "me")).status, 401);
  assert.equal(
    (
      await call(p, "auth/start", "POST", {
        kind: "setup",
        name: "user",
        key,
        label: "bad",
      })
    ).status,
    403,
  );
  await click("Sign in with passkey");
  await btn("Open Bakery.json").waitFor();
  console.log("First administrator and passkey login passed");
  await p.waitForFunction(
    () => document.querySelector(".thumb.image img")?.naturalWidth > 0,
  );
  await p.evaluate(() => document.fonts.ready);
  await p.waitForFunction(() =>
    [...document.querySelectorAll(".thumb.image img")].every(
      (i) => i.naturalWidth > 0,
    ),
  );
  await p.mouse.move(0, 0);
  await shot("home");
  const me = (await call(p, "me")).data;
  assert.equal(me.admin, true);
  assert.equal(
    (await call(p, "admin", "POST", { action: "create", name: "second" }))
      .status,
    428,
  );
  assert.equal(
    (
      await call(p, "files", "POST", {
        action: "mkdir",
        path: "backups/folder",
      })
    ).status,
    403,
  );
  assert.equal((await call(p, "files?path=media/inaccessible")).status, 403);
  const ranges = [];
  p.on("response", (r) => {
    if (r.url().includes("/content?") && r.url().includes(".json"))
      ranges.push([r.status(), Number(r.headers()["content-length"])]);
  });
  for (const name of ["large", "huge", "Bakery"]) {
    await click("Open " + name + ".json");
    await p.waitForSelector(".tree-line");
    if (name === "Bakery") {
      await p.getByText("batches", { exact: true }).click();
      await click("Table");
      await p.waitForSelector("tbody tr");
      assert.equal(await p.locator("tbody tr").count(), 100);
      await click("Next page");
      await p.waitForSelector("tbody tr");
      assert.equal(await p.locator("tbody tr").count(), 35);
      await shot("table");
    }
    await click("Close preview");
  }
  assert(
    ranges.length >= 3 &&
      ranges.every(([status, len]) => status === 206 && len <= 262144),
  );
  console.log("Large JSON byte ranges", ranges);
  for (const [name, selector] of [
    ["orders.csv", "tbody tr"],
    ["server.rs", ".code-frame .hljs-keyword"],
    ["project.pdf", ".pdf-pages canvas[width]"],
    ["alpine.jpg", ".large-image img"],
    ["coast.mp4", "video"],
    ["afterglow.mp3", "audio"],
  ]) {
    await click("Open " + name);
    await p.waitForSelector(selector);
    if (["video", "audio"].includes(selector)) {
      await p.waitForFunction(
        (sel) => document.querySelector(".preview " + sel)?.currentTime > 0.1,
        selector,
      );
      await p
        .locator(".preview " + selector)
        .evaluate((v) => (v.currentTime = 3));
      await p.waitForFunction(
        (sel) => document.querySelector(".preview " + sel)?.currentTime > 3,
        selector,
      );
    }
    await click("Close preview");
  }
  console.log("CSV, code, PDF, images and media passed");
  const test = await call(p, "transfers", "POST", {
    dest: "media/upload.txt",
    size: 6,
  });
  const path = "transfers/" + test.data.id;
  const patch = (n, data) =>
    call(p, path, "PATCH", data, {
      "Content-Type": "application/offset+octet-stream",
      "Upload-Offset": String(n),
    });
  assert.equal((await patch(0, "abc")).status, 204);
  assert.equal((await patch(0, "abc")).status, 409);
  server.kill();
  await server.exited;
  await start(false);
  assert.equal((await call(p, path, "HEAD")).offset, "3");
  assert.equal((await patch(3, "def")).status, 204);
  assert.equal(readFileSync(dir + "/media/upload.txt", "utf8"), "abcdef");
  const job = await call(p, "transfers", "POST", {
    dest: "media/copy.txt",
    source: "backups/test.txt",
  });
  assert.equal(job.status, 200);
  for (let n = 0; n < 40; n++) {
    const { data } = await call(p, "transfers");
    if (data.some((t) => t.id === job.data.id && t.status === "done")) break;
    if (n === 39)
      console.log(
        "Jobs",
        data.map((t) => t.status),
      );
    await Bun.sleep(125);
  }
  assert.equal(
    readFileSync(dir + "/media/copy.txt", "utf8"),
    "backup contents",
  );
  for (const v of [
    { action: "mkdir", path: "media/dir" },
    { action: "move", path: "media/upload.txt", dest: "media/dir/a.txt" },
  ])
    assert.equal((await call(p, "files", "POST", v)).status, 200);
  const trash = await call(p, "files", "POST", {
    action: "trash",
    path: "media/dir",
  });
  assert.equal(
    (await call(p, "files", "POST", { action: "restore", path: trash.data.id }))
      .status,
    200,
  );
  console.log("Restart, upload resume, copy, move, trash and restore passed");
  await click("Settings");
  await p.getByRole("menuitem", { name: "Account settings" }).click();
  await click("Manage users");
  await p.getByLabel("New username").fill("reader");
  await click("Create account");
  await p.getByText("Awaiting enrollment").waitFor();
  const reader = await device();
  await reader.goto(url + "/enroll");
  await reader.getByLabel("Username").fill("reader");
  await reader.getByLabel("Passkey name").fill("Phone");
  await click("Create passkey", reader);
  await reader.getByText(/Match code/).waitFor();
  const code = (await reader.getByText(/Match code/).innerText()).match(
    /\d{10}/,
  )[0];
  await click("Refresh requests");
  await click("Approve Phone · " + code);
  await p.getByText("1 passkey(s)", { exact: false }).nth(1).waitFor();
  await click("Sign in with passkey", reader);
  await reader
    .getByText(/No locations assigned/)
    .first()
    .waitFor();
  assert.equal((await call(reader, "admin")).status, 403);
  assert.equal((await call(reader, "files?path=media")).status, 403);
  await p.getByLabel("reader access to Media").selectOption("read");
  await p.waitForFunction(
    () =>
      document.querySelector('select[aria-label="reader access to Media"]')
        .value === "read" && !document.querySelector("fieldset").disabled,
  );
  await reader.reload();
  await reader.getByLabel("Username").fill("reader");
  await click("Sign in with passkey", reader);
  await btn("Open Bakery.json", reader).waitFor();
  assert.equal(
    (await call(reader, "transfers", "POST", { dest: "media/a", size: 1 }))
      .status,
    403,
  );
  assert.equal(
    (await call(reader, "content?path=backups/test.txt")).status,
    403,
  );
  await click("Close");
  await p.setViewportSize({ width: 390, height: 840 });
  await click("Open Bakery.json");
  await click("Switch to dark mode");
  await p.waitForSelector(".tree-line");
  await shot("mobile");
  await click("Close preview");
  const replacement = await device();
  await replacement.goto(url + "/enroll");
  await click("Last administrator recovery", replacement);
  await replacement.getByLabel("Username").fill("alex");
  await replacement.getByLabel("Passkey name").fill("Replacement");
  await click("Create passkey", replacement);
  const recovery = (
    await replacement.getByText(/Match code/).innerText()
  ).match(/\d{10}/)[0];
  assert.equal((await call(replacement, "me")).status, 401);
  const recover = () =>
    Bun.spawnSync(["target/debug/pantry", "recover", "alex", recovery], {
      env: { ...process.env, PANTRY_CONFIG: config },
    }).exitCode;
  assert.equal(recover(), 0);
  assert.notEqual(recover(), 0);
  assert.equal((await call(p, "me")).status, 401);
  await click("Sign in with passkey", replacement);
  await btn("Open Bakery.json", replacement).waitFor();
  console.log(
    "Last administrator recovery, code consumption and session revocation passed",
  );
  const db = new Database(dir + "/data/pantry.db");
  db.run("UPDATE sessions SET touched=unixepoch()-86401");
  assert.equal((await call(replacement, "me")).status, 401);
  db.close();
  await p.evaluate(() => navigator.serviceWorker.ready);
  const cache = await p.evaluate(async () =>
    Promise.all(
      (await caches.keys()).map(async (k) =>
        (await (await caches.open(k)).keys()).map((r) => r.url),
      ),
    ),
  );
  assert(
    cache.flat().length > 0 && !cache.flat().some((v) => v.includes("/api/")),
  );
  assert.equal(errors.length, 0);
  console.log(
    "Approval, location isolation, mobile, expiry and shell caching passed",
  );
} catch (e) {
  console.error(
    (await p.locator("body").innerText())
      .replace(/\d{10}/g, "[code]")
      .slice(-350),
  );
  await shot("failure");
  throw e;
} finally {
  server?.kill();
  await server?.exited;
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
