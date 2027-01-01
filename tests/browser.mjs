import { creationPermissions } from "./creation-permissions.mjs";
import { permissions, batchPermissions } from "./permissions.mjs";
import { uploadRecovery } from "./upload-recovery.mjs";
import { transferQueue } from "./transfer-queue.mjs";
import { checkShellUpdate } from "./upgrade.mjs";
import { downloads } from "./downloads.mjs";
import { identityPreviews } from "./identities.mjs";
import {
  cleanup,
  cli,
  recovery,
  reissue,
  device,
  dir,
  errors,
  start,
  stop,
  url,
} from "./fixture.mjs";
import {
  existsSync,
  utimesSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  copyFileSync,
  truncateSync,
  symlinkSync,
} from "node:fs";
import assert from "node:assert/strict";
import { Database } from "bun:sqlite";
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
const p = await device();
const btn = (s, pg = p) => pg.getByRole("button", { name: s, exact: true });
const click = (s, pg = p) => btn(s, pg).click();
const setTheme = async (theme) => {
  await click("Settings");
  const name = theme === "dark" ? "Dark mode" : "Light mode";
  await p.getByRole("menuitem", { name, exact: true }).click();
  await p.locator(`html[data-theme="${theme}"]`).waitFor();
};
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
  await checkShellUpdate(await device());
  await start(true);
  await p.goto(url);
  await p.getByLabel("Username").waitFor();
  await shot("setup");
  for (const path of [
    "files?path=media",
    "content?path=media/server.rs",
    "archives/unknown",
    "transfers",
    "server-settings",
    "me",
    "inspect?path=media/alpine.jpg",
    "thumbnail?path=media/alpine.jpg",
    "usage?path=media",
  ])
    assert.equal((await call(p, path)).status, 401);
  assert.equal((await call(p, "admin")).status, 404);
  assert.equal((await call(p, "archives", "POST", [])).status, 401);
  assert.equal((await call(p, "permissions", "POST", {})).status, 401);
  assert.equal((await p.request.get(url + "/enroll")).status(), 404);
  const previous = reissue();
  const key = reissue();
  assert.equal(
    (
      await call(p, "auth/start", "POST", {
        kind: "setup",
        name: "alex",
        key: previous,
        label: "Desktop",
      })
    ).status,
    403,
  );
  await p.getByLabel("First administrator enrollment key").fill(key);
  await p.getByLabel("Username").fill("alex");
  await p.getByLabel("Passkey name").fill("Desktop");
  await click("Create passkey");
  await btn("Sign in with passkey").waitFor();
  assert.notEqual(cli("reissue").exitCode, 0);
  assert.equal(
    (await p.locator(".login-card form").innerText()).trim(),
    "Sign in with passkey",
  );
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
  assert.equal(await p.getByLabel("Username").count(), 0);
  assert.equal(await p.getByText("Set up an invited account").count(), 0);
  for (const kind of ["enroll", "recover"]) {
    assert.equal(
      (
        await call(p, "auth/start", "POST", {
          kind,
          name: "alex",
          label: "unavailable",
        })
      ).status,
      400,
    );
  }
  await p.reload();
  await btn("Sign in with passkey").waitFor();
  await shot("login");
  for (const name of ["alex", "unknown", ""]) {
    const attempt = await call(p, "auth/start", "POST", {
      kind: "login",
      name,
    });
    assert.equal(attempt.status, 400);
    assert.equal(attempt.data.publicKey, undefined);
  }
  assert.equal(
    (await call(p, "auth/start", "POST", { kind: "verify" })).status,
    401,
  );
  const login = await call(p, "auth/start", "POST", { kind: "login" });
  assert.equal(login.status, 200);
  assert.equal(login.data.publicKey.allowCredentials?.length ?? 0, 0);
  assert.equal(login.data.publicKey.userVerification, "required");
  await click("Sign in with passkey");
  await p.getByText("This folder is empty").waitFor();
  const myFiles = p
    .locator(".sidebar")
    .getByRole("button", { name: "My files", exact: true });
  async function checkHome(sidebar, id, label) {
    const home = sidebar.getByRole("button", { name: "My files", exact: true });
    assert.equal(await home.getAttribute("data-folder"), id);
    assert.equal(
      await sidebar.locator('[data-folder="' + id + '"]').count(),
      1,
    );
    assert.equal(
      await sidebar.getByRole("button", { name: label, exact: true }).count(),
      0,
    );
  }
  await checkHome(p.locator(".sidebar"), "files", "General");
  await p.goto(url + "/browse/files");
  await p.getByText("This folder is empty").waitFor();
  assert.equal(await btn("Sign out").locator("svg").count(), 1);
  assert.equal(await p.locator(".sidebar .theme-toggle").count(), 0);
  // Pause one step of startup so a single frame of partial UI is observable.
  async function holdReload(endpoint, inspect) {
    const path = "**/api/v1/" + endpoint;
    const release = Promise.withResolvers();
    await p.route(
      path,
      async (route) => {
        await release.promise;
        await route.continue();
      },
      { times: 1 },
    );
    const pending = p.waitForRequest(path);
    await p.reload();
    await pending;
    try {
      assert.equal(await p.locator(".gate, .app").count(), 0);
      await inspect?.();
    } finally {
      release.resolve();
    }
  }
  await holdReload("files?*", async () => {
    await p.waitForTimeout(100);
    assert.equal(await p.locator(".gate, .app").count(), 0);
    assert.equal(
      await p.evaluate(() => performance.getEntriesByType("paint").length),
      0,
    );
    await p.getByText("Opening…", { exact: true }).waitFor();
    assert.equal(await p.getByText("This folder is empty").count(), 0);
  });
  await p.getByText("This folder is empty").waitFor();
  await checkHome(p.locator(".sidebar"), "files", "General");
  assert.equal(await myFiles.getAttribute("aria-current"), "page");
  await shot("home-default");
  const sidebarDrop = async (item, target) => {
    const box = await btn("Open " + item).boundingBox();
    const over = await btn(target).boundingBox();
    await p.mouse.move(box.x + 30, box.y + 30);
    await p.mouse.down();
    await p.mouse.move(over.x + over.width / 2, over.y + over.height / 2, {
      steps: 10,
    });
    await p.waitForFunction(
      () =>
        Number(
          getComputedStyle(document.querySelector(".drag-preview")).opacity,
        ) < 0.4,
    );
    assert.equal(await btn(target).getAttribute("data-drag-over"), "");
    await shot("sidebar-" + target);
    await p.mouse.up();
    await p.locator(".drag-preview").waitFor({ state: "detached" });
  };
  await click("Media");
  await btn("Open Bakery.json").waitFor();
  await sidebarDrop("Bakery.json", "My files");
  await p.getByText("Copy queued in Transfers").waitFor();
  await myFiles.click();
  await p.getByRole("heading", { name: "My files" }).waitFor();
  await btn("Open Bakery.json").waitFor();
  assert.deepEqual(
    readFileSync(dir + "/files/Bakery.json"),
    readFileSync(dir + "/media/Bakery.json"),
  );
  await downloads({ p, btn, click, dir, call });
  await btn("Open test.txt").waitFor();
  await sidebarDrop("test.txt", "Media");
  await click("Media");
  await p.getByRole("heading", { name: "Media" }).waitFor();
  await btn("Open test.txt").waitFor();
  assert.equal(
    readFileSync(dir + "/media/test.txt", "utf8"),
    "backup contents",
  );
  await myFiles.click();
  await click("Settings");
  await p.getByRole("menuitem", { name: "Account settings" }).click();
  await click("My files location: General");
  await p.getByRole("menuitem", { name: "Media", exact: true }).click();
  await btn("My files location: Media").waitFor();
  await click("Close");
  await btn("General").waitFor();
  await checkHome(p.locator(".sidebar"), "media", "Media");
  for (const endpoint of ["me", "files?*", "auth/status"]) {
    await holdReload(endpoint, async () => {
      if (endpoint !== "auth/status") return;
      await p.waitForTimeout(180);
      assert.equal(await p.locator(".gate").count(), 0);
      await p.locator(".login-card").waitFor();
      assert.equal(await p.locator(".gate form, .app").count(), 0);
    });
    await btn("General").waitFor();
    assert.equal(await btn("Open Bakery.json").count(), 1);
    assert.equal(await p.locator(".gate").count(), 0);
  }
  console.log("Fast and delayed session and folder checks on reload passed");
  await checkHome(p.locator(".sidebar"), "media", "Media");
  console.log(
    "My files configuration, account preference and sidebar drop targets passed",
  );
  await btn("Open Bakery.json").waitFor();
  assert.equal(
    await p.locator(".build-version").textContent(),
    process.env.PANTRY_VERSION || "local",
  );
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
  // Wide screens leave empty space on both sides of the centered listing.
  const sidebar = await p.locator(".sidebar").boundingBox();
  const edge = sidebar.x + sidebar.width;
  const dragAcross = async (x, y, endX, endY) => {
    await p.mouse.move(x, y);
    await p.mouse.down();
    await p.mouse.move(endX, endY, { steps: 6 });
    const box = await p.locator(".marquee").boundingBox({ timeout: 1500 });
    await p.mouse.up();
    assert(Math.abs(box.x - Math.min(x, endX)) < 1);
    await p.getByText("1 selected", { exact: true }).waitFor();
    await click("Clear selection");
  };
  const card = await p.locator(".file-card").first().boundingBox();
  await dragAcross(edge + 2, card.y + 10, card.x + 20, card.y + 30);
  await click("List view");
  const rows = p.locator(".list article");
  const checks = rows.getByRole("checkbox");
  const selectPage = p.getByRole("checkbox", {
    name: "Select all on this page",
  });
  assert.equal(await checks.count(), await rows.count());
  const checkedRows = () =>
    rows
      .locator("input")
      .evaluateAll((inputs) =>
        inputs.flatMap((input, i) => (input.checked ? [i] : [])),
      );
  await checks.nth(1).click();
  const checkOutline = () =>
    checks.nth(1).evaluate((el) => getComputedStyle(el).outlineStyle);
  await p.keyboard.down("Shift");
  assert.equal(await checkOutline(), "none");
  await p.keyboard.up("Shift");
  assert.deepEqual(await checkedRows(), [1]);
  await p.keyboard.press("Tab");
  await p.keyboard.press("Shift+Tab");
  assert.notEqual(await checkOutline(), "none");
  await checks.nth(1).click();
  await checks.nth(5).click({ modifiers: ["Shift"] });
  assert.deepEqual(await checkedRows(), [5]);
  await checks.nth(1).click();
  await checks.nth(1).click();
  await checks.nth(7).click({ modifiers: ["Shift"] });
  assert.deepEqual(await checkedRows(), [5, 6, 7]);
  await click("Clear selection");
  await checks.nth(2).click();
  assert(await selectPage.evaluate((input) => input.indeterminate));
  await checks.nth(5).click({ modifiers: ["Shift"] });
  assert.deepEqual(await checkedRows(), [2, 3, 4, 5]);
  await p.getByText("4 selected", { exact: true }).waitFor();
  await click("Open alpine.jpg");
  await btn("Close preview").waitFor();
  assert.deepEqual(await checkedRows(), [2, 3, 4, 5]);
  await click("Next file");
  await click("Close preview");
  await p.locator(".preview").waitFor({ state: "detached" });
  assert.deepEqual(await checkedRows(), [2, 3, 4, 5]);
  await click("Open Bakery.json");
  await btn("Close preview").waitFor();
  await p.goBack();
  await p.locator(".preview").waitFor({ state: "detached" });
  assert.deepEqual(await checkedRows(), [2, 3, 4, 5]);
  await checks.nth(3).click({ modifiers: ["Shift"] });
  assert.deepEqual(await checkedRows(), [2, 3]);
  await click("Clear selection");
  await checks.nth(4).click();
  await checks.nth(1).click({ modifiers: ["Shift"] });
  assert.deepEqual(await checkedRows(), [1, 2, 3, 4]);
  await checks.nth(2).press("Space");
  assert.deepEqual(await checkedRows(), [1, 3, 4]);
  await p.keyboard.press("Delete");
  await p.getByRole("dialog", { name: "Move 3 items to trash?" }).waitFor();
  await click("Cancel");
  await selectPage.click();
  assert(await selectPage.isChecked());
  assert.equal((await checkedRows()).length, await rows.count());
  await selectPage.click();
  assert.deepEqual(await checkedRows(), []);
  assert.equal(await btn("Clear selection").count(), 0);
  const firstFile = p.locator(".list .file-card").first();
  const firstIs = (name) =>
    firstFile
      .getByRole("button", { name: "Open " + name, exact: true })
      .waitFor();
  const sizeHeader = btn("Sort by Size");
  assert.equal(await sizeHeader.count(), 1);
  await sizeHeader.hover();
  assert(await sizeHeader.locator("svg").isVisible());
  await sizeHeader.click();
  await firstIs("huge.json");
  assert.equal(await btn("Sort files").textContent(), "Size");
  assert.equal(
    await sizeHeader.getAttribute("aria-description"),
    "Sorted descending",
  );
  await sizeHeader.press("Enter");
  await firstIs("test.txt");
  assert.equal(
    await sizeHeader.getAttribute("aria-description"),
    "Sorted ascending",
  );
  await click("Sort by Name");
  await firstIs("Bakery.json");
  await click("Sort by Type");
  await firstIs("afterglow.mp3");
  const fileKinds = await p
    .locator(".list .file-card .col-kind")
    .allTextContents();
  assert.deepEqual(fileKinds, [...fileKinds].sort());
  await click("Sort files");
  await p.getByRole("menuitem", { name: "Z to A", exact: true }).click();
  await firstIs("coast.mp4");
  assert.equal(
    await btn("Sort by Type").getAttribute("aria-description"),
    "Sorted descending",
  );
  await click("Sort files");
  await p.getByRole("menuitem", { name: "Date modified", exact: true }).click();
  await p
    .locator(".list .file-card")
    .last()
    .getByRole("button", { name: "Open orders.csv" })
    .waitFor();
  assert.equal(
    await btn("Sort by Date modified").getAttribute("aria-pressed"),
    "true",
  );
  assert.deepEqual(await checkedRows(), []);
  console.log("List header sorting and sort menu passed");
  const row = await rows.first().boundingBox();
  await dragAcross(
    p.viewportSize().width - 2,
    row.y + 5,
    row.x + row.width - 20,
    row.y + 20,
  );
  // Starting above a scrolled list must skip rows hidden behind the header.
  const pane = p.locator("main.browse");
  const top = (await pane.boundingBox()).y;
  const secondRow = await rows.nth(1).boundingBox();
  await pane.evaluate((el, y) => (el.scrollTop = y), secondRow.y - top + 5);
  await dragAcross(row.x + 180, 10, row.x + 200, top + 12);
  await pane.evaluate((el) => (el.scrollTop = 0));
  await click("Grid view");
  await setTheme("dark");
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
  await myFiles.click();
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
  await setTheme("light");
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
  await p.keyboard.press("Control+a");
  await p.getByText("100 selected", { exact: true }).waitFor();
  for (const mobile of [false, true]) {
    if (mobile) await p.setViewportSize({ width: 390, height: 840 });
    await click("Move selection to trash");
    const dialog = p.getByRole("dialog", { name: "Move 100 items to trash?" });
    const list = dialog.getByRole("list");
    await list.waitFor();
    const rows = list.getByRole("listitem");
    assert.equal(await rows.count(), 100);
    const more = dialog.getByText(/^\d+ more$/);
    await dialog.getByText("93 more", { exact: true }).waitFor();
    const actions = dialog.locator("footer");
    const before = await actions.boundingBox();
    assert(before && before.y + before.height <= p.viewportSize().height);
    await shot(mobile ? "trash-100-mobile" : "trash-100");
    await rows.nth(49).evaluate((row) => row.scrollIntoView({ block: "end" }));
    await dialog.getByText("50 more", { exact: true }).waitFor();
    await rows.last().scrollIntoViewIfNeeded();
    await more.waitFor({ state: "hidden" });
    assert(await list.evaluate((el) => el.scrollTop > 0));
    assert.deepEqual(await actions.boundingBox(), before);
    await list.evaluate((el) => {
      el.scrollTop = 0;
    });
    await dialog.getByText("93 more", { exact: true }).waitFor();
    await click("Cancel");
  }
  await p.setViewportSize({ width: 1344, height: 824 });
  await click("Clear selection");
  console.log(
    "100-item trash confirmation scrolls independently on desktop and mobile",
  );
  await myFiles.click();
  await btn("Open Bakery.json").waitFor();
  console.log(
    "Loading delay, preview continuity, totals, deep links and history passed",
  );
  const me = (await call(p, "me")).data;
  assert.equal(me.name, "alex");
  assert.equal((await call(p, "admin")).status, 404);
  assert.equal(
    (await call(p, "admin", "POST", { action: "create", name: "second" }))
      .status,
    404,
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
  await myFiles.click();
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
  await stop();
  await start(false);
  assert.equal((await call(p, path, "HEAD")).offset, "3");
  assert.equal((await patch(3, "def")).status, 204);
  assert.equal(readFileSync(dir + "/media/upload.txt", "utf8"), "abcdef");
  // Two clients can start before a third writer creates the same destination.
  const race = await Promise.all(
    ["a", "b"].map(async (text) => {
      const { data } = await call(p, "transfers", "POST", {
        dest: "media/race.txt",
        size: 1,
      });
      return { text, id: data.id };
    }),
  );
  writeFileSync(dir + "/media/race.txt", "original");
  await Promise.all(
    race.map(async ({ id, text }) => {
      const res = await call(p, "transfers/" + id, "PATCH", text, {
        "Content-Type": "application/offset+octet-stream",
        "Upload-Offset": "0",
      });
      assert.equal(res.status, 204);
    }),
  );
  assert.equal(readFileSync(dir + "/media/race.txt", "utf8"), "original");
  const history = (await call(p, "transfers")).data;
  for (const { id, text } of race) {
    const saved = history.find((t) => t.id === id);
    assert.match(saved.dest, /^media\/race \(copy( 2)?\)\.txt$/);
    assert.equal(readFileSync(dir + "/" + saved.dest, "utf8"), text);
  }
  assert.equal(
    (
      await call(p, "transfers", "POST", {
        source: "backups/test.txt",
        dest: "media/race.txt",
      })
    ).status,
    409,
  );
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
  assert.equal(await menuItem("Edit permissions").count(), 1);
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
  const dropFiles = async (files) => {
    const dispatch = (type) =>
      dnd.send("Input.dispatchDragEvent", {
        type,
        x: 750,
        y: 680,
        data: { items: [], files, dragOperationsMask: 1 },
      });
    await dispatch("dragEnter");
    await dispatch("dragOver");
    const tip = p.locator(".drop-tip");
    await tip.getByText("Drop here to upload").waitFor();
    await tip.getByText("Documents").waitFor();
    await dispatch("drop");
    await tip.waitFor({ state: "detached" });
  };
  await dropFiles([source, dir + "/invoice.txt"]);
  await btn("Open invoice.txt").waitFor();
  assert.equal(
    readFileSync(dir + "/media/Documents/On disk/Nested/plan.txt", "utf8"),
    "folder drop",
  );
  assert(existsSync(dir + "/media/Documents/On disk/Nested/Empty"));
  console.log("Desktop folder tree and mixed file drop passed");
  await permissions({ p, btn, click, dir, call, shot });
  writeFileSync(dir + "/invoice.txt", "second");
  await dropFiles([dir + "/invoice.txt"]);
  await btn("Open invoice (copy).txt").waitFor();
  await p.getByText("Uploaded invoice (copy).txt", { exact: true }).waitFor();
  writeFileSync(dir + "/invoice.txt", "");
  await dropFiles([dir + "/invoice.txt"]);
  await btn("Open invoice (copy 2).txt").waitFor();
  assert.equal(
    readFileSync(dir + "/media/Documents/invoice.txt", "utf8"),
    "file drop",
  );
  assert.equal(
    readFileSync(dir + "/media/Documents/invoice (copy).txt", "utf8"),
    "second",
  );
  assert.equal(
    readFileSync(dir + "/media/Documents/invoice (copy 2).txt", "utf8"),
    "",
  );
  console.log(
    "Drop prompt, duplicate and concurrent uploads preserved all file contents",
  );
  await batchPermissions({ p, btn, click, dir, call, shot });
  // Keep the two marquee targets adjacent even if uploads span several seconds.
  for (const copy of ["invoice (copy).txt", "invoice (copy 2).txt"])
    utimesSync(dir + "/media/Documents/" + copy, now - 60, now - 60);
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
  const trashRequests = [];
  p.on("request", (request) => {
    if (
      request.method() === "POST" &&
      request.url().endsWith("/api/v1/files") &&
      request.postDataJSON().action === "trash"
    )
      trashRequests.push(request.postDataJSON().path);
  });
  const confirmTrash = p.getByRole("dialog", { name: /move .*to trash\?/i });
  await click("Actions for invoice.txt");
  await menuItem("Move to trash").click();
  await confirmTrash.getByText("invoice.txt", { exact: true }).waitFor();
  await click("Cancel");
  await btn("Open notes.txt").click({ modifiers: ["Control"] });
  await btn("Open invoice.txt").click({ modifiers: ["Control"] });
  await btn("Open notes.txt").click({ button: "right" });
  assert.equal(await menuItem("Rename").count(), 0);
  await menuItem("Move to trash").click();
  await confirmTrash
    .getByRole("heading", { name: "Move 2 items to trash?" })
    .waitFor();
  for (const name of ["invoice.txt", "notes.txt"])
    await confirmTrash.getByText(name, { exact: true }).waitFor();
  assert.equal(await confirmTrash.getByText(/^\d+ more$/).count(), 0);
  await shot("trash-confirmation");
  await click("Cancel");
  await click("Move selection to trash");
  await confirmTrash.waitFor();
  await p.keyboard.press("Escape");
  await confirmTrash.waitFor({ state: "detached" });
  await p.keyboard.press("Delete");
  await confirmTrash.waitFor();
  await confirmTrash
    .locator("button:focus")
    .filter({ hasText: "Cancel" })
    .waitFor();
  assert.deepEqual(trashRequests, []);
  await confirmTrash
    .getByRole("button", { name: "Move to trash", exact: true })
    .click();
  await p.getByText("This folder is empty").waitFor();
  assert.equal(trashRequests.length, 2);
  await click("Undo");
  await btn("Open notes.txt").waitFor();
  await btn("Open invoice.txt").waitFor();
  await click("Actions for invoice.txt");
  await menuItem("Move to trash").click();
  await confirmTrash
    .getByRole("button", { name: "Move to trash", exact: true })
    .click();
  await btn("Open invoice.txt").waitFor({ state: "detached" });
  await btn("Open notes.txt").waitFor();
  await click("Actions for notes.txt");
  await menuItem("Move to trash").click();
  await confirmTrash
    .getByRole("button", { name: "Move to trash", exact: true })
    .click();
  await p.getByText("This folder is empty").waitFor();
  assert.equal(trashRequests.length, 4);
  await click("Trash");
  await btn("Open invoice.txt").waitFor();
  assert.equal(await p.getByText(/No automatic expiry/).count(), 0);
  await btn("Open invoice.txt").click({ button: "right" });
  assert.equal(await menuItem("Download").count(), 0);
  assert.equal(await menuItem("Download ZIP").count(), 0);
  assert.equal(await btn("Download selection").count(), 0);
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
  await myFiles.click();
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
  await myFiles.click();
  await btn("Open Bakery.json").waitFor();
  const payload = Buffer.alloc(10 * 1024 * 1024, 65);
  let hold = true;
  const holdChunk = async (r) => {
    if (
      r.request().method() === "PATCH" &&
      hold &&
      r.request().headers()["upload-offset"] === "4194304"
    ) {
      while (hold) await Bun.sleep(30);
    }
    await r.continue().catch(() => {});
  };
  await p.route("**/api/v1/transfers/*", holdChunk);
  await p.locator('input[type="file"][multiple]').setInputFiles({
    name: "Field recording.wav",
    mimeType: "audio/wav",
    buffer: payload,
  });
  const uploadToast = p.getByRole("region", { name: "Upload progress" });
  const ring = uploadToast.getByRole("progressbar", { name: "Total upload" });
  await uploadToast.getByText("Field recording.wav").waitFor();
  assert.equal(await uploadToast.getByRole("button").count(), 0);
  await p.waitForFunction(
    () =>
      Number(
        document
          .querySelector(".upload-toast [role=progressbar]")
          ?.getAttribute("aria-valuenow"),
      ) >= 40,
  );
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
  await uploadToast.waitFor({ state: "detached" });
  hold = false;
  await shot("transfers");
  await myFiles.click();
  await btn("Open Bakery.json").waitFor();
  const chooseFiles = p.locator('input[type="file"][multiple]');
  await chooseFiles.setInputFiles({
    name: "Field recording.wav",
    mimeType: "audio/wav",
    buffer: Buffer.from("other file"),
  });
  await p.getByText("Uploaded Field recording.wav", { exact: true }).waitFor();
  await click("Transfers");
  await click("Resume Field recording.wav");
  await btn("Dismiss Field recording (copy).wav").waitFor();
  assert.equal(
    readFileSync(dir + "/media/Field recording.wav", "utf8"),
    "other file",
  );
  assert.equal(
    readFileSync(dir + "/media/Field recording (copy).wav").length,
    payload.length,
  );
  await click("Dismiss Field recording (copy).wav");
  await click("Dismiss Field recording.wav");
  await p.reload();
  await p.getByRole("table", { name: "Transfers" }).waitFor();
  await p.setViewportSize({ width: 390, height: 840 });
  await shot("mobileTransfers");
  assert(
    await p.locator("main").evaluate((el) => el.scrollWidth === el.clientWidth),
  );
  await p.setViewportSize({ width: 1344, height: 824 });
  await myFiles.click();
  await btn("Open Bakery.json").waitFor();
  console.log(
    "Transfer table, in-flight pause/resume, dismiss and mobile layout passed",
  );
  await transferQueue({ p, btn, click, dir, chooseFiles, myFiles, shot, call });
  await creationPermissions({ p, btn, click, dir, call, shot });
  hold = true;
  const longName =
    "December recording from the west coast with a very long filename.wav";
  await chooseFiles.setInputFiles(
    ["intro.wav", longName, "outro.wav"].map((name, i) => ({
      name,
      mimeType: "audio/wav",
      buffer: i === 1 ? payload : Buffer.alloc(1024 ** 2),
    })),
  );
  const toggle = btn("Uploading 3 files");
  await toggle.waitFor();
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  await toggle.click();
  const fileRings = uploadToast.getByRole("list").getByRole("progressbar");
  await uploadToast.getByText("Done").waitFor();
  await p.waitForFunction(
    () =>
      Number(
        document
          .querySelectorAll(".upload-toast li [role=progressbar]")[1]
          ?.getAttribute("aria-valuenow"),
      ) >= 40,
  );
  const values = await fileRings.evaluateAll((els) =>
    els.map((el) => Number(el.getAttribute("aria-valuenow"))),
  );
  assert.equal(values[0], 100);
  assert.equal(values[2], 0);
  assert.equal(
    Number(await ring.getAttribute("aria-valuenow")),
    Math.floor((100 + values[1] * 10) / 12),
  );
  assert(
    await uploadToast
      .getByText(longName)
      .evaluate((el) => el.scrollWidth > el.clientWidth),
  );
  await shot("uploadProgress");
  await toggle.click();
  assert.equal(await fileRings.count(), 0);
  hold = false;
  await uploadToast.waitFor({ state: "detached" });
  await p.getByText("Uploaded 3 files").waitFor();
  await p.unroute("**/api/v1/transfers/*", holdChunk);
  console.log(
    "Upload toast, pause, expandable batch and byte-weighted progress passed",
  );
  await uploadRecovery({ p, call, click, btn, chooseFiles, myFiles });
  await identityPreviews({ dir, p, click, btn, shot, call, setTheme });
  await click("Settings");
  await p.getByRole("menuitem", { name: "Account settings" }).click();
  assert.equal(await btn("Rename passkey Desktop").locator("svg").count(), 1);
  assert.equal(await btn("Remove passkey Desktop").locator("svg").count(), 1);
  assert(await btn("Remove passkey Desktop").isDisabled());
  await shot("passkeys");
  assert.equal(await btn("Manage users").count(), 0);
  await click("Close");
  const db = new Database(dir + "/data/pantry.db");
  // Exercise an existing account's limited access without any management API.
  const owner = db.query("SELECT id,grants FROM users WHERE name='alex'").get();
  const grants = (value) =>
    db.run("UPDATE users SET grants=? WHERE id=?", [value, owner.id]);
  grants("{}");
  const historyWithoutAccess = (await call(p, "transfers?page=0")).data;
  assert.equal(historyWithoutAccess.completed, 0);
  assert.deepEqual(historyWithoutAccess.jobs, []);
  for (const path of [
    "files?path=media",
    "usage?path=media",
    "inspect?path=media/alpine.jpg",
    "thumbnail?path=media/alpine.jpg",
  ])
    assert.equal((await call(p, path)).status, 403);
  grants(JSON.stringify({ media: "read" }));
  assert.equal(
    (
      await call(p, "permissions", "POST", {
        path: "media/Documents",
        version: "stale",
        mode: 0o755,
      })
    ).status,
    403,
  );
  assert.equal((await call(p, "me")).data.locations[0].id, "media");
  assert.equal(
    (await call(p, "account", "POST", { action: "home", id: "files" })).status,
    403,
  );
  assert.equal((await call(p, "files?path=files")).status, 403);
  assert.equal(
    (await call(p, "transfers", "POST", { dest: "media/a", size: 1 })).status,
    403,
  );
  assert.equal((await call(p, "content?path=backups/test.txt")).status, 403);
  assert.equal(
    (
      await call(p, "archives", "POST", [
        { path: "backups/test.txt", version: "stale" },
      ])
    ).status,
    403,
  );
  grants(owner.grants);
  await p.setViewportSize({ width: 390, height: 840 });
  await click("Navigation");
  await checkHome(p.locator(".drawer .sidebar"), "media", "Media");
  await setTheme("dark");
  await p.route(
    "**/api/v1/logout",
    async (route) => {
      await Bun.sleep(350);
      await route.fulfill({ status: 503, json: { error: "Sign out failed" } });
    },
    { times: 1 },
  );
  await click("Sign out");
  assert(await btn("Sign out").isDisabled());
  await p.getByRole("alert").getByText("Sign out failed").waitFor();
  assert.equal((await call(p, "me")).status, 200);
  await click("Navigation");
  assert(await btn("Sign out").isEnabled());
  await p.keyboard.press("Escape");
  await click("Open Bakery.json");
  await p.waitForSelector(".tree-line");
  await shot("mobile");
  await click("Close preview");
  assert.notEqual(cli("recover", "alex", "1234567890").exitCode, 0);
  const cancelled = await recovery("alex");
  assert.notEqual(await cancelled.finish(""), 0);
  assert.equal((await call(p, "me")).status, 200);
  const replacement = await device();
  const consoleSession = await recovery("alex");
  const sent = [];
  replacement.on("request", (r) => {
    if (r.url().includes("/api/")) sent.push(r.url());
  });
  await replacement.goto(consoleSession.link);
  await click("Create replacement passkey", replacement);
  const answer = await replacement.getByLabel("Passkey response").inputValue();
  assert.deepEqual(sent, []);
  assert.equal((await call(p, "me")).status, 200);
  assert.equal(await consoleSession.finish(answer), 0);
  assert.equal((await call(p, "me")).status, 401);
  assert.equal(db.query("SELECT COUNT(*) AS n FROM users").get().n, 1);
  assert.equal(db.query("SELECT id FROM users").get().id, owner.id);
  const another = await recovery("alex");
  assert.notEqual(await another.finish(answer), 0);
  await replacement.goto(url);
  await click("Sign in with passkey", replacement);
  await btn("Open Bakery.json", replacement).waitFor();
  console.log(
    "Console recovery, cancellation, single-use registration and session revocation passed",
  );
  const verification = await call(replacement, "auth/start", "POST", {
    kind: "verify",
  });
  assert.equal(verification.status, 200);
  assert.equal(verification.data.publicKey.allowCredentials?.length ?? 0, 0);
  const proof = await replacement.evaluate(async (options) => {
    const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(options);
    return (await navigator.credentials.get({ publicKey })).toJSON();
  }, verification.data.publicKey);
  await click("Sign out", replacement);
  await btn("Sign in with passkey", replacement).waitFor();
  assert.equal(
    (await replacement.locator(".login-card form").innerText()).trim(),
    "Sign in with passkey",
  );
  assert.equal(await replacement.locator(".app").count(), 0);
  assert.equal(
    (await call(replacement, "auth/finish", "POST", proof)).status,
    401,
  );
  assert.equal((await call(replacement, "me")).status, 401);
  console.log("Sidebar sign-out, mobile retry and session invalidation passed");
  await replacement.reload();
  await btn("Sign in with passkey", replacement).waitFor();
  // Keep the card stable while the browser owns the passkey prompt.
  const loginCard = replacement.locator(".login-card");
  const initialBounds = await loginCard.boundingBox();
  const checkCard = async (label) => {
    assert.equal((await loginCard.locator("form").innerText()).trim(), label);
    assert.equal(await loginCard.locator("input").count(), 0);
    assert.equal(await loginCard.locator("button").count(), 1);
    assert.deepEqual(await loginCard.boundingBox(), initialBounds);
  };
  await replacement.evaluate(() => {
    navigator.credentials.get = async () => {
      delete navigator.credentials.get;
      await new Promise((resolve) => {
        window.cancelPicker = resolve;
      });
      throw new DOMException("Cancelled", "NotAllowedError");
    };
  });
  await click("Sign in with passkey", replacement);
  await replacement.waitForFunction(() => !!window.cancelPicker);
  await Bun.sleep(380);
  assert(await btn("Sign in with passkey", replacement).isDisabled());
  await checkCard("Sign in with passkey");
  await replacement.evaluate(() => window.cancelPicker());
  await loginCard.locator("button:enabled").waitFor();
  await checkCard("Sign in with passkey");
  await replacement.route(
    "**/api/v1/auth/finish",
    (route) =>
      route.fulfill({ status: 401, json: { error: "Sign in with a passkey" } }),
    { times: 1 },
  );
  await click("Sign in with passkey", replacement);
  await btn("Sign-in failed. Try again", replacement).waitFor();
  await checkCard("Sign-in failed. Try again");
  const retry = replacement.waitForRequest("**/api/v1/auth/start");
  await click("Sign-in failed. Try again", replacement);
  assert.deepEqual((await retry).postDataJSON(), { kind: "login" });
  await btn("Open Bakery.json", replacement).waitFor();
  console.log(
    "Stable sign-in card during passkey prompt, cancellation, failure and retry passed",
  );
  assert.equal(
    db.run("UPDATE sessions SET touched=unixepoch()-86401").changes,
    1,
  );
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
  console.log("Location isolation, mobile, expiry and shell caching passed");
} catch (e) {
  console.error(
    (await p.locator("body").innerText())
      .replace(/\d{10}/g, "[code]")
      .slice(-350),
  );
  await shot("failure");
  throw e;
} finally {
  await cleanup();
}
