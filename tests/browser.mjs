import { chromium } from "../web/node_modules/playwright-core/index.mjs";
import {
  existsSync,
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
const pantry = process.env.PANTRY_TEST_BIN || "target/debug/pantry";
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
const folder = "Summer #1 & 50%";
mkdirSync(dir + "/media/Photos/" + folder);
for (let i = 0; i < 251; i++)
  writeFileSync(
    dir + "/media/Photos/" + folder + "/" + i + ".tmp",
    new Uint8Array(4096),
  );
const movie = dir + "/media/Projects/Trail.mkv";
const makeMovie = Bun.spawnSync([
  "ffmpeg",
  "-v",
  "error",
  "-f",
  "lavfi",
  "-i",
  "testsrc2=s=320x180:d=4",
  "-c:v",
  "libvpx",
  "-threads",
  "2",
  "-speed",
  "8",
  "-f",
  "matroska",
  movie,
]);
assert.equal(makeMovie.exitCode, 0, makeMovie.stderr.toString());
truncateSync(movie, 1024 ** 3);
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
  server = Bun.spawn([pantry], {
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
    "usage?path=media",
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
  if (process.env.PANTRY_TEST_BIN)
    await p.waitForFunction(
      () => document.querySelector(".thumb.video img")?.naturalWidth > 0,
    );
  await shot("home");
  await p.setViewportSize({ width: 2200, height: 940 });
  const wide = await btn("Open alpine.jpg").boundingBox();
  await shot("wide-grid");
  await click("Switch to dark mode");
  await p.mouse.move(wide.x + 50, wide.y + 45);
  await p.mouse.down();
  await p.mouse.move(wide.x + 165, wide.y + 95, { steps: 5 });
  const ghost = p.locator(".drag-preview");
  await ghost.waitFor();
  await p.waitForFunction(
    () => document.querySelector(".drag-preview img")?.naturalWidth > 0,
  );
  assert.equal(await ghost.locator(".dots").count(), 0);
  assert.deepEqual(await btn("Open alpine.jpg").boundingBox(), wide);
  const original = await p.locator("article[data-dragging]").evaluate((el) => {
    const css = getComputedStyle(el);
    return [css.filter, Number(css.opacity)];
  });
  assert.equal(original[0], "grayscale(1)");
  assert(original[1] < 0.5);
  await shot("image-drag");
  await p.mouse.up();
  await ghost.waitFor({ state: "detached" });
  assert.equal(await p.locator(".preview").count(), 0);
  await click("Actions for alpine.jpg");
  await p.getByRole("menuitem", { name: "Copy to…" }).click();
  const picker = p.getByRole("dialog");
  await picker.getByRole("button", { name: "Music", exact: true }).waitFor();
  await shot("picker");
  assert.deepEqual(
    {
      compact: wide.width < 250,
      nativeSelects: await picker.locator("select").count(),
      folderBrowser: await picker
        .getByRole("navigation", { name: "Destination" })
        .count(),
    },
    { compact: true, nativeSelects: 0, folderBrowser: 1 },
  );
  assert(await btn("Copy here").isDisabled());
  const choose = (folder) =>
    picker.getByRole("button", { name: folder, exact: true }).click();
  await choose("Photos");
  await choose(folder);
  await picker.getByText("No subfolders").waitFor();
  await p.setViewportSize({ width: 390, height: 810 });
  await shot("picker-mobile");
  assert(
    await picker
      .locator(".picker-crumbs")
      .evaluate((el) => el.clientWidth === el.scrollWidth),
  );
  assert(await picker.evaluate((el) => el.clientWidth === el.scrollWidth));
  await choose("Media");
  await choose("Projects");
  await picker.getByText("No subfolders").waitFor();
  await click("New destination folder");
  await picker.getByLabel("Folder name").fill("Selected");
  await choose("Create folder");
  await picker.getByText("Selected", { exact: true }).waitFor();
  await click("Change destination name");
  await picker.getByLabel("Destination name", { exact: true }).fill("copy.jpg");
  await click("Save name");
  await click("Copy here");
  await btn("Dismiss copy.jpg").waitFor();
  assert.deepEqual(
    readFileSync(dir + "/media/Projects/Selected/copy.jpg"),
    readFileSync(dir + "/media/alpine.jpg"),
  );
  await p.setViewportSize({ width: 1344, height: 824 });
  await click("My files");
  await click("Actions for Projects");
  await p.getByRole("menuitem", { name: "Move to…" }).click();
  assert(
    await picker
      .getByRole("button", { name: "Projects", exact: true })
      .isDisabled(),
  );
  await click("Cancel");
  console.log(
    "Destination picker, nested browse, new folder, copy as and self-move guard passed",
  );
  await click("Switch to light mode");
  await p.setViewportSize({ width: 1344, height: 824 });
  await click("List view");
  await p.route(
    "**/api/v1/files?*",
    async (r) => {
      await Bun.sleep(470);
      await r.continue();
    },
    { times: 1 },
  );
  await click("Open Photos");
  await p.waitForTimeout(95);
  assert(
    !/Opening…|0 items|This folder is empty/.test(
      await p.locator("main").innerText(),
    ),
    "Loading flash during fast navigation",
  );
  await p.getByText("Opening…", { exact: true }).waitFor();
  await click("Open " + folder);
  await p.getByText("251 items").waitFor();
  assert.equal(
    new URL(p.url()).pathname,
    "/browse/media/Photos/" + encodeURIComponent(folder),
  );
  await p.reload();
  await p.getByText("251 items").waitFor();
  await click("Grid view");
  await p.locator(".collection .count").filter({ hasText: "251" }).waitFor();
  assert.equal(await p.locator(".collection h2 button").count(), 0);
  await p.locator(".file-card .entry").nth(39).scrollIntoViewIfNeeded();
  const scrollY = await p.locator("main.browse").evaluate((el) => el.scrollTop);
  assert(scrollY > 0);
  await p.locator(".file-card .entry").nth(39).click();
  await p.waitForSelector(".code-frame");
  await p.context().route(
    "**/api/v1/content?*",
    async (r) => {
      await Bun.sleep(190);
      await r.continue();
    },
    { times: 1 },
  );
  await click("Next page");
  await p.waitForTimeout(55);
  assert.equal(await p.locator(".code-frame").count(), 1);
  assert.equal(await p.getByText("Reading preview…").count(), 0);
  await p.waitForFunction(
    () => document.querySelector('[aria-label="Page number"]')?.value === "2",
  );
  let unlock;
  const stalled = new Promise((resolve) => {
    unlock = resolve;
  });
  await p.context().route(
    "**/api/v1/content?*",
    async (r) => {
      await stalled;
      await r.continue();
    },
    { times: 1 },
  );
  await click("Next page");
  await p.getByText("Reading preview…", { exact: true }).waitFor();
  const retained = await p.locator(".code-frame").count();
  unlock();
  assert.equal(retained, 1);
  await p.waitForFunction(
    () => document.querySelector('[aria-label="Page number"]')?.value === "3",
  );
  await click("Next file");
  assert.equal(await p.locator(".preview .theme-toggle").count(), 0);
  const here = p.url();
  await p.goBack();
  await p.locator(".preview").waitFor({ state: "detached" });
  assert.equal(p.url(), here);
  assert.equal(
    await p.locator("main.browse").evaluate((el) => el.scrollTop),
    scrollY,
  );
  await p.goForward();
  await btn("Close preview").waitFor();
  await click("Close preview");
  await p.locator(".preview").waitFor({ state: "detached" });
  await p.goBack();
  await btn("Open " + folder).waitFor();
  await p.goForward();
  await p.getByText("251", { exact: true }).waitFor();
  await click("My files");
  await btn("Open Bakery.json").waitFor();
  console.log(
    "Loading delay, preview continuity, totals, deep links and history passed",
  );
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
      await p.waitForFunction(
        () => document.querySelectorAll("tbody tr").length === 35,
      );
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
    await p.waitForSelector(selector, { state: "attached" });
    if (["video", "audio"].includes(selector)) {
      await p.waitForFunction(
        (sel) => document.querySelector(".preview " + sel)?.readyState >= 1,
        selector,
      );
      assert.deepEqual(
        await p
          .locator(".preview " + selector)
          .evaluate((el) => [el.autoplay, el.paused, el.currentTime]),
        [false, true, 0],
      );
      const stage = await p.locator(".preview .view-content").boundingBox();
      const bar = await p.locator(".preview .transport").boundingBox();
      assert(Math.abs(stage.x + stage.width / 2 - bar.x - bar.width / 2) < 2);
      assert(stage.y + stage.height - bar.y - bar.height < 45);
      await click("Play");
      await p.waitForFunction(
        (sel) => document.querySelector(".preview " + sel)?.currentTime > 0.1,
        selector,
      );
      await click("Pause");
      await btn("Play").waitFor();
      await click("Mute");
      await btn("Unmute").waitFor();
      await click("Unmute");
      await p.getByLabel("Playback speed").selectOption("1.5");
      assert.deepEqual(
        await p
          .locator(".player " + selector)
          .evaluate((el) => [el.controls, el.paused, el.playbackRate]),
        [false, true, 1.5],
      );
      await shot(selector + "Player");
      if (selector === "video") {
        await click("Fullscreen");
        await btn("Exit fullscreen").waitFor();
        await click("Exit fullscreen");
      }
      await p.getByLabel("Seek", { exact: true }).focus();
      await p.keyboard.press("ArrowRight");
      await p.waitForFunction(
        () =>
          document.querySelector(".player video,.player audio").currentTime >
          0.1,
      );
      await p
        .locator(".preview " + selector)
        .evaluate((v) => (v.currentTime = 3));
      await click("Play");
      await p.waitForFunction(
        (sel) => document.querySelector(".preview " + sel)?.currentTime > 3,
        selector,
      );
    }
    await click("Close preview");
  }
  console.log("CSV, code, PDF, images and media passed");
  await click("Storage summary");
  await p.getByRole("meter", { name: "Media" }).waitFor();
  await click("Breakdown for Backups");
  await p.locator(".summary-locations").getByText("test.txt").waitFor();
  await shot("storage");
  await click("Close");
  await click("Open Projects");
  // The previous folder's video stays visible while Projects loads.
  const poster = btn("Open Trail.mkv").locator(".thumb.video img");
  await poster.waitFor();
  await p.waitForFunction(
    () => document.querySelector(".thumb.video img")?.naturalWidth > 0,
  );
  const thumb = await poster.getAttribute("src");
  assert(thumb.includes("/thumbnail?"));
  assert.equal(
    new URL(thumb, url).searchParams.get("path"),
    "media/Projects/Trail.mkv",
  );
  const image = await p.request.get(url + thumb);
  assert.equal(image.status(), 200);
  assert((await image.body()).length < 100000);
  const cacheDb = new Database(dir + "/data/previews-v1.sqlite", {
    readonly: true,
  });
  assert(cacheDb.query("SELECT count(*) AS n FROM images").get().n > 0);
  cacheDb.close();
  truncateSync(movie, 1024 ** 3 + 1);
  assert.equal((await p.request.get(url + thumb)).status(), 412);
  await click("My files");
  await btn("Open Bakery.json").waitFor();
  console.log(
    "Player controls, storage summary, MKV poster and invalidation passed",
  );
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
  const menuItem = (name) => p.getByRole("menuitem", { name, exact: true });
  await btn("Open Bakery.json").click({ button: "right" });
  await menuItem("Rename").waitFor();
  const contextList = await p.getByRole("menuitem").allTextContents();
  await p.keyboard.press("Escape");
  if (await btn("Clear selection").count()) await click("Clear selection");
  await click("Actions for Bakery.json");
  await menuItem("Rename").waitFor();
  assert.deepEqual(
    await p.getByRole("menuitem").allTextContents(),
    contextList,
  );
  await menuItem("File details").click();
  await p.getByRole("dialog", { name: "File details" }).waitFor();
  await click("Close");
  await btn("Open Documents").click({ button: "right" });
  await menuItem("Folder details").click();
  await p.getByRole("dialog", { name: "Folder details" }).waitFor();
  await click("Close");
  if (await btn("Clear selection").count()) await click("Clear selection");
  await click("Open Documents");
  await p.getByText("This folder is empty").waitFor();
  await p
    .locator("main")
    .click({ button: "right", position: { x: 150, y: 250 } });
  await menuItem("Upload files").waitFor();
  await menuItem("New folder").click();
  await p.locator(".modal input").fill("Archive");
  await p.locator(".modal input").press("Enter");
  await btn("Open Archive").waitFor();
  console.log("Shared context actions and background folder creation passed");
  const source = dir + "/On disk";
  mkdirSync(source + "/Nested/Empty", { recursive: true });
  writeFileSync(source + "/Nested/plan.txt", "folder drop");
  writeFileSync(dir + "/invoice.txt", "file drop");
  const dnd = await p.context().newCDPSession(p);
  for (const type of ["dragEnter", "dragOver", "drop"])
    await dnd.send("Input.dispatchDragEvent", {
      type,
      x: 750,
      y: 680,
      data: {
        items: [],
        files: [source, dir + "/invoice.txt"],
        dragOperationsMask: 1,
      },
    });
  await btn("Open invoice.txt").waitFor();
  assert.equal(
    readFileSync(dir + "/media/Documents/On disk/Nested/plan.txt", "utf8"),
    "folder drop",
  );
  assert(existsSync(dir + "/media/Documents/On disk/Nested/Empty"));
  console.log("Desktop folder tree and mixed file drop passed");
  await p.locator('input[type="file"][multiple]').setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("notes"),
  });
  await btn("Open notes.txt").waitFor();
  const first = await btn("Open notes.txt").boundingBox(),
    second = await btn("Open invoice.txt").boundingBox();
  const y = first.y + first.height / 2;
  await p.mouse.move(Math.min(first.x, second.x) - 14, y - 5);
  await p.mouse.down();
  await p.mouse.move(Math.max(first.x, second.x) + 40, y + 10, { steps: 10 });
  await p.waitForSelector(".marquee");
  await p.mouse.up();
  await p.getByText("2 selected", { exact: true }).waitFor();
  if (await p.locator(".toast").count()) {
    const toast = await p.locator(".toast").boundingBox();
    const bar = await p.locator(".selection-bar").boundingBox();
    assert(toast.y + toast.height < bar.y);
  }
  await shot("selection");
  await click("Copy selection");
  await choose("On disk");
  await choose("Nested");
  await choose("Empty");
  await picker.getByText("No subfolders").waitFor();
  await shot("multi-picker");
  await click("Cancel");
  const sourceCard = btn("Open notes.txt");
  const archive = await btn("Open Archive").boundingBox();
  const startDrag = async () => {
    await p.mouse.move(first.x + 45, y);
    await p.mouse.down();
    await p.mouse.move(first.x + 70, y - 16, { steps: 4 });
    await p.waitForSelector(".drag-preview", { timeout: 1500 });
  };
  await startDrag();
  const held = p.locator(".drag-preview");
  assert.equal(await held.locator(".dots").count(), 0);
  assert.equal(await p.locator("article[data-dragging]").count(), 2);
  assert.deepEqual(await sourceCard.boundingBox(), first);
  await p.keyboard.press("Escape");
  await p.mouse.up();
  assert.equal(await held.count(), 0);
  assert.equal(await p.locator("article[data-dragging]").count(), 0);
  await startDrag();
  await p.mouse.move(
    archive.x + archive.width / 2,
    archive.y + archive.height / 2,
    { steps: 9 },
  );
  await p.waitForFunction(
    () =>
      Number(
        getComputedStyle(document.querySelector(".drag-preview")).opacity,
      ) < 0.4,
  );
  await shot("folder-hover");
  await p.mouse.up();
  await btn("Open invoice.txt").waitFor({ state: "detached" });
  await click("Open Archive");
  await btn("Open invoice.txt").waitFor();
  await btn("Open notes.txt").click({ modifiers: ["Control"] });
  await btn("Open invoice.txt").click({ modifiers: ["Control"] });
  await btn("Open notes.txt").click({ button: "right" });
  assert.equal(await menuItem("Rename").count(), 0);
  await menuItem("Move to trash").click();
  await p.getByText("This folder is empty").waitFor();
  await click("Trash");
  await btn("Open invoice.txt").waitFor();
  await btn("Open invoice.txt").click({ button: "right" });
  await menuItem("Delete permanently").click();
  await p.getByText(/cannot be undone/).waitFor();
  await click("Cancel");
  if (await btn("Clear selection").count()) await click("Clear selection");
  await btn("Open notes.txt").click({ modifiers: ["Control"] });
  await btn("Open invoice.txt").click({ modifiers: ["Control"] });
  await click("Restore selection");
  await p.getByText("Trash is empty").waitFor();
  console.log("Marquee, internal drag, bulk trash and restore passed");
  const duplicate = await call(p, "transfers", "POST", {
    source: "media/Documents/On disk",
    dest: "media/Documents/Duplicate",
  });
  assert.equal(duplicate.status, 200);
  let copied;
  for (let n = 0; n < 50; n++) {
    copied = (await call(p, "transfers")).data.find(
      (t) => t.id === duplicate.data.id,
    );
    if (copied?.status === "done") break;
    await Bun.sleep(125);
  }
  assert.equal(copied?.status, "done");
  assert.equal(copied.size, "folder drop".length);
  assert.equal(copied.offset, copied.size);
  await click("My files");
  await btn("Open Bakery.json").waitFor();
  await click("Open Documents");
  await click("Open Archive");
  await btn("Open notes.txt").click({ modifiers: ["Control"] });
  await btn("Open invoice.txt").click({ modifiers: ["Control"] });
  await btn("Open invoice.txt").click({ button: "right" });
  await menuItem("Move to…").click();
  await click("Up one level");
  await choose("Duplicate");
  await choose("Nested");
  await choose("Empty");
  await picker.getByText("No subfolders").waitFor();
  await click("Move here");
  await p.getByText("This folder is empty").waitFor();
  for (const name of ["invoice.txt", "notes.txt"]) {
    assert(!existsSync(dir + "/media/Documents/Archive/" + name));
    assert(existsSync(dir + "/media/Documents/Duplicate/Nested/Empty/" + name));
  }
  await click("My files");
  await btn("Open Bakery.json").waitFor();
  const payload = Buffer.alloc(10 * 1024 * 1024, 65);
  let hold = true;
  await p.route("**/api/v1/transfers/*", async (r) => {
    if (
      r.request().method() === "PATCH" &&
      hold &&
      r.request().headers()["upload-offset"] === "4194304"
    ) {
      while (hold) await Bun.sleep(30);
    }
    await r.continue().catch(() => {});
  });
  await p.locator('input[type="file"][multiple]').setInputFiles({
    name: "Field recording.wav",
    mimeType: "audio/wav",
    buffer: payload,
  });
  await click("Transfers");
  await p.getByRole("table", { name: "Transfers" }).waitFor();
  await btn("Pause Field recording.wav").waitFor();
  await p.waitForFunction(
    () =>
      Number(
        document
          .querySelector(
            '[aria-label="Field recording.wav"][role="progressbar"]',
          )
          ?.getAttribute("aria-valuenow"),
      ) >= 40,
  );
  await click("Pause Field recording.wav");
  await btn("Resume Field recording.wav").waitFor();
  hold = false;
  await shot("transfers");
  await click("Resume Field recording.wav");
  await btn("Dismiss Field recording.wav").waitFor();
  assert.equal(
    readFileSync(dir + "/media/Field recording.wav").length,
    payload.length,
  );
  await click("Dismiss Field recording.wav");
  await p.reload();
  await p.getByRole("table", { name: "Transfers" }).waitFor();
  await p.setViewportSize({ width: 390, height: 840 });
  await shot("mobileTransfers");
  assert(
    await p.locator("main").evaluate((el) => el.scrollWidth === el.clientWidth),
  );
  await p.setViewportSize({ width: 1344, height: 824 });
  await click("My files");
  await btn("Open Bakery.json").waitFor();
  console.log(
    "Transfer table, in-flight pause/resume, dismiss and mobile layout passed",
  );
  await click("Settings");
  await p.getByRole("menuitem", { name: "Account settings" }).click();
  assert.equal(await btn("Rename passkey Desktop").locator("svg").count(), 1);
  assert.equal(await btn("Remove passkey Desktop").locator("svg").count(), 1);
  assert(await btn("Remove passkey Desktop").isDisabled());
  await shot("passkeys");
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
  assert.equal((await call(reader, "usage?path=media")).status, 403);
  assert.equal(
    (await call(reader, "thumbnail?path=media/alpine.jpg")).status,
    403,
  );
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
  await click("Navigation");
  await p.locator(".drawer .theme-toggle").click();
  await p.keyboard.press("Escape");
  await click("Open Bakery.json");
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
    Bun.spawnSync([pantry, "recover", "alex", recovery], {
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
