import assert from "node:assert/strict";
import { chmodSync, statSync, existsSync } from "node:fs";
import { start, stop } from "./fixture.mjs";

export async function creationPermissions({ p, btn, click, dir, call, shot }) {
  const settings = p.getByRole("dialog", { name: "Server settings" });
  const digits = settings.getByLabel("Octal mode");
  const fileMode = settings.getByRole("status", { name: "Files" });
  const mode = (path) => statSync(dir + "/" + path).mode & 0o777;
  const get = async () => (await call(p, "server-settings")).data;
  const post = (body) => call(p, "server-settings", "POST", body);
  const initial = await get();
  assert.deepEqual(initial.defaultPermissions, {
    source: "static",
    mode: 0o750,
  });
  const parent = { source: "parent" };
  assert.equal((await post({ defaultPermissions: parent })).status, 428);
  for (const invalid of [0o000, 0o644, 0o4755]) {
    assert.equal(
      (await post({ defaultPermissions: { source: "static", mode: invalid } }))
        .status,
      400,
    );
  }
  assert.deepEqual(await get(), initial);
  const mkdir = async (path) => {
    assert.equal(
      (await call(p, "files", "POST", { action: "mkdir", path })).status,
      200,
    );
  };
  const upload = async (dest, body) => {
    const created = await call(p, "transfers", "POST", {
      dest,
      size: body.length,
    });
    assert.equal(created.status, 200);
    if (!body) return;
    assert.equal(
      mode(dest.split("/")[0] + "/.pantry/" + created.data.id),
      0o600,
    );
    const patch = await call(p, "transfers/" + created.data.id, "PATCH", body, {
      "Content-Type": "application/offset+octet-stream",
      "Upload-Offset": "0",
      "Upload-Mode": "buffered",
    });
    assert.equal(patch.status, 204);
  };
  async function open() {
    await click("Settings");
    await p.getByRole("menuitem", { name: "Server settings" }).click();
    await settings.waitFor();
  }
  async function save() {
    await click("Save");
    await settings.waitFor({ state: "detached" });
  }

  await mkdir("media/Defaults");
  assert.equal(mode("media/Defaults"), 0o750);
  await open();
  assert(await settings.getByRole("radio", { name: "Static" }).isChecked());
  assert.equal(await digits.inputValue(), "750");
  await digits.click();
  assert.equal(
    await digits.evaluate((el) => getComputedStyle(el).outlineStyle),
    "none",
  );
  assert.equal(
    await digits.evaluate((el) => getComputedStyle(el).boxShadow),
    "none",
  );
  await shot("focused-mode");
  await fileMode.dblclick();
  assert.equal(await fileMode.evaluate((el) => el.matches(":focus")), false);
  assert.equal(await p.evaluate(() => getSelection().toString()), "");
  assert.equal(
    await fileMode.evaluate((el) => getComputedStyle(el).cursor),
    "default",
  );
  await digits.press("Tab");
  assert(
    await settings
      .getByLabel("Owner read")
      .evaluate((el) => el.matches(":focus")),
  );
  assert.equal(await fileMode.textContent(), "640");
  const initialHeight = (await settings.boundingBox()).height;
  for (const invalid of ["888", "077", "70"]) {
    await digits.fill(invalid);
    assert(await btn("Save").isDisabled());
    assert.equal(await digits.getAttribute("aria-invalid"), "true");
    assert.equal(await settings.getByRole("alert").count(), 0);
    assert.equal((await settings.boundingBox()).height, initialHeight);
    assert.equal(await fileMode.textContent(), "");
  }
  await shot("invalid-mode");
  await digits.fill("755");
  assert.equal(await fileMode.textContent(), "644");
  await digits.fill("770");
  assert.equal(await digits.getAttribute("aria-invalid"), "false");
  assert.equal(await fileMode.textContent(), "660");
  await settings.getByLabel("Others read").check();
  await settings.getByLabel("Others enter").check();
  assert.equal(await digits.inputValue(), "775");
  assert.equal(await fileMode.textContent(), "664");
  await shot("static");
  await p.setViewportSize({ width: 320, height: 560 });
  assert(
    await settings.evaluate(
      (el) =>
        el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
    ),
  );
  await shot("static-mobile");
  await p.setViewportSize({ width: 1344, height: 824 });
  await save();
  assert.equal((await get()).concurrentUploads, initial.concurrentUploads);
  await mkdir("media/Defaults/Sub");
  await upload("media/Defaults/Sub/file.txt", "example");
  assert.equal(mode("media/Defaults"), 0o750);
  assert.equal(mode("media/Defaults/Sub"), 0o775);
  assert.equal(mode("media/Defaults/Sub/file.txt"), 0o664);
  await open();
  await settings.getByText("Follow parent", { exact: true }).click();
  assert.equal(await settings.getByRole("textbox").count(), 0);
  assert.equal(await settings.getByRole("checkbox").count(), 0);
  await shot("parent");
  await save();
  // Older clients changing the concurrency limit must preserve Follow parent.
  assert.equal(
    (await post({ concurrentUploads: initial.concurrentUploads })).status,
    200,
  );
  await stop();
  await start(false);
  assert.deepEqual((await get()).defaultPermissions, parent);
  await open();
  assert(
    await settings.getByRole("radio", { name: "Follow parent" }).isChecked(),
  );
  await click("Cancel");
  chmodSync(dir + "/media/Defaults", 0o755);
  await mkdir("media/Defaults/Season");
  await upload("media/Defaults/Season/episode.txt", "video");
  await upload("media/Defaults/empty.txt", "");
  assert.equal(mode("media/Defaults/Season"), 0o755);
  assert.equal(mode("media/Defaults/Season/episode.txt"), 0o644);
  assert.equal(mode("media/Defaults/empty.txt"), 0o644);
  assert.equal(mode("media/.pantry"), 0o700);
  const filesMode = mode("files");
  try {
    chmodSync(dir + "/files", 0o700);
    await mkdir("files/Private");
    assert.equal(mode("files/Private"), 0o700);
    await upload("files/Private/example", "data");
    assert.equal(mode("files/Private/example"), 0o600);
    const dest = "files/Private/Copy";
    const copy = await call(p, "transfers", "POST", {
      source: "media/Defaults/Sub",
      dest,
    });
    assert.equal(copy.status, 200);
    for (let i = 0; i < 60 && !existsSync(dir + "/" + dest); i++)
      await Bun.sleep(100);
    assert.equal(mode(dest), 0o700);
    assert.equal(mode(dest + "/file.txt"), 0o600);
    assert.equal(mode("media/Defaults/Sub/file.txt"), 0o664);
  } finally {
    chmodSync(dir + "/files", filesMode);
  }
  await open();
  await settings.getByText("Static", { exact: true }).click();
  await digits.fill("750");
  await save();
  assert.deepEqual(await get(), initial);
  console.log(
    "Server-wide static and parent permissions, restart, uploads and copies passed",
  );
}
