import assert from "node:assert/strict";
import { chmodSync, statSync } from "node:fs";

export async function permissions({ p, btn, click, dir, call, shot }) {
  const parent = "media/Documents";
  const path = parent + "/On disk";
  const folder = dir + "/" + path;
  const nested = folder + "/Nested";
  const file = nested + "/plan.txt";
  const modes = () =>
    [folder, nested, file].map((name) => statSync(name).mode & 0o777);
  const initial = [0o750, 0o750, 0o640];
  assert.deepEqual(modes(), initial);
  const { items } = (await call(p, "files?path=" + parent)).data;
  const entry = items.find((item) => item.id === path);
  const { uid, gid } = statSync(folder);
  assert.equal(entry.mode, 0o750);
  assert.equal(entry.uid, uid);
  assert.equal(entry.gid, gid);
  const body = { path, version: entry.version, mode: 0o755 };
  for (const [change, status] of [
    [{}, 428],
    [{ path: "backups/test.txt" }, 403],
    [{ path: "media" }, 403],
    [{ path: "media/.pantry" }, 400],
    [{ path: "media/inaccessible" }, 403],
    [{ path: parent + "/invoice.txt" }, 400],
    [{ mode: 0o4755 }, 400],
    [{ mode: 0o000 }, 400],
  ])
    assert.equal(
      (await call(p, "permissions", "POST", { ...body, ...change })).status,
      status,
    );
  assert.deepEqual(modes(), initial);

  const dialog = p.getByRole("dialog", { name: "Edit permissions" });
  const edit = () =>
    p.getByRole("menuitem", { name: "Edit permissions" }).click();
  const mode = dialog.getByLabel("Octal mode");
  const save = btn("Save permissions");
  const success = p.getByText("Permissions saved", { exact: true });
  await btn("Open On disk").click({ button: "right" });
  await edit();
  assert.equal(await mode.inputValue(), "750");
  assert(
    await dialog
      .getByRole("heading", { name: "Edit permissions" })
      .evaluate((el) => el === document.activeElement),
  );
  assert(await mode.evaluate((el) => el.selectionStart === el.selectionEnd));
  assert(await save.isDisabled());
  await dialog.getByLabel("Others read").check();
  await dialog.getByLabel("Others enter").check();
  assert.equal(await mode.inputValue(), "755");
  await shot("permissions");
  await click("Cancel");
  assert.deepEqual(modes(), initial);
  if (await btn("Clear selection").count()) await click("Clear selection");

  await click("Actions for On disk");
  await edit();
  await mode.fill("888");
  assert(await save.isDisabled());
  await mode.fill("755");
  assert(await dialog.getByLabel("Others enter").isChecked());
  const release = Promise.withResolvers();
  await p.route(
    "**/api/v1/permissions",
    async (route) => {
      await release.promise;
      await route.continue();
    },
    { times: 1 },
  );
  const pending = p.waitForRequest("**/api/v1/permissions");
  await save.click();
  await pending;
  try {
    assert(await save.isDisabled());
    await dialog.getByText("Saving…").waitFor();
    assert.equal(await success.count(), 0);
    assert.deepEqual(modes(), initial);
  } finally {
    release.resolve();
  }
  await success.waitFor();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(modes(), [0o755, 0o750, 0o640]);

  await p.setViewportSize({ width: 360, height: 740 });
  await click("Actions for On disk");
  await edit();
  assert.equal(await mode.inputValue(), "755");
  await dialog.getByLabel("Include subfolders and files").check();
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shot("permissions-mobile");
  await save.click();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(modes(), [0o755, 0o755, 0o644]);
  assert.equal(statSync(nested + "/Empty").mode & 0o777, 0o755);

  await p.setViewportSize({ width: 1344, height: 824 });
  await click("Actions for On disk");
  await edit();
  await mode.fill("770");
  chmodSync(folder, 0o750);
  await save.click();
  await dialog
    .getByRole("alert")
    .getByText(/changed/i)
    .waitFor();
  assert.deepEqual(modes(), [0o750, 0o755, 0o644]);
  await click("Cancel");
  // Verification for a stale edit cannot approve a different operation.
  const reuse = await call(p, "server-settings", "POST", {
    defaultPermissions: { source: "parent" },
  });
  assert.equal(reuse.status, 428);
  console.log(
    "Folder permissions, delayed save, recursive access and stale edits passed",
  );
}
