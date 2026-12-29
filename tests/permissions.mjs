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
    [{ path: parent + "/invoice.txt", recursive: true }, 400],
    [{ path: parent + "/invoice.txt", mode: 0o040 }, 400],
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

export async function batchPermissions({ p, btn, click, dir, call, shot }) {
  const parent = "media/Documents";
  const invoice = "invoice.txt";
  const copy = "invoice (copy).txt";
  const local = (name) => dir + "/" + parent + "/" + name;
  const mode = (name) => statSync(local(name)).mode & 0o777;
  const dialog = p.getByRole("dialog", { name: "Edit permissions" });
  const action = p.getByRole("menuitem", { name: "Edit permissions" });
  const digits = dialog.getByLabel("Octal mode");
  const save = btn("Save permissions");
  const select = (name) =>
    btn("Open " + name).click({ modifiers: ["Control"] });
  const clear = async () => {
    if (await btn("Clear selection").count()) await click("Clear selection");
  };
  const submit = async () => {
    await save.click();
    await dialog.waitFor({ state: "detached" });
    await clear();
  };
  await clear();
  await click("Actions for " + invoice);
  await p.getByRole("menuitem", { name: "File details" }).waitFor();
  assert.equal(await action.count(), 1);
  await action.click();
  assert.equal(await digits.inputValue(), "640");
  assert.equal(
    await dialog.getByLabel("Include subfolders and files").count(),
    0,
  );
  assert.equal(await dialog.getByLabel("Others enter").count(), 0);
  await digits.fill("040");
  assert(await save.isDisabled());
  await digits.fill("640");
  await dialog.getByLabel("Owner execute").check();
  assert.equal(await digits.inputValue(), "740");
  await shot("file-permissions");
  await submit();
  assert.equal(mode(invoice), 0o740);

  const { items } = (await call(p, "files?path=" + parent)).data;
  const target = (name) => {
    const { id, version } = items.find((item) => item.name === name);
    return { path: id, version };
  };
  const files = [target(invoice), target(copy)];
  const post = (body) =>
    call(p, "permissions", "POST", { mode: 0o755, items: files, ...body });
  for (const [body, status] of [
    [{}, 428],
    [{ items: [] }, 400],
    [{ items: [files[0], target("Archive")] }, 400],
    [{ items: [files[0], files[0]] }, 400],
    [
      { items: [files[0], { path: "backups/test.txt", version: "stale" }] },
      403,
    ],
    [{ recursive: true }, 400],
    [{ mask: 0o1777 }, 400],
    [{ mode: 0o4755 }, 400],
  ])
    assert.equal((await post(body)).status, status);
  await select(invoice);
  await select("Archive");
  await click("Actions for " + invoice);
  await p.getByRole("menuitem", { name: "Download ZIP" }).waitFor();
  assert.equal(await action.count(), 0);
  await p.keyboard.press("Escape");
  assert.equal(await btn("Edit permissions").count(), 0);
  await clear();

  await select(invoice);
  await select(copy);
  await btn("Open " + invoice).click({ button: "right" });
  await action.click();
  await dialog.getByText("2 files", { exact: true }).waitFor();
  const mixed = dialog.getByLabel("Owner execute");
  assert(await mixed.evaluate((el) => el.indeterminate));
  assert.equal(await digits.inputValue(), "");
  await mixed.click();
  assert.equal(await digits.inputValue(), "740");
  await mixed.click();
  assert.equal(await digits.inputValue(), "640");
  await mixed.click();
  assert(await mixed.evaluate((el) => el.indeterminate));
  assert(await save.isDisabled());
  await dialog.getByLabel("Others read").check();
  assert(await mixed.evaluate((el) => el.indeterminate));
  await shot("batch-files");
  await submit();
  assert.equal(mode(invoice), 0o744);
  assert.equal(mode(copy), 0o644);
  assert.equal(mode("invoice (copy 2).txt"), 0o640);

  await select(invoice);
  await select(copy);
  await click("Actions for " + copy);
  await action.click();
  await digits.fill("644");
  assert.equal(await mixed.evaluate((el) => el.indeterminate), false);
  chmodSync(local(copy), 0o600);
  await save.click();
  await dialog
    .getByRole("alert")
    .getByText(/changed/i)
    .waitFor();
  assert.equal(mode(invoice), 0o744);
  assert.equal(mode(copy), 0o600);
  await click("Cancel");
  await clear();
  await select(copy);
  await select(invoice);
  await click("Edit permissions");
  await digits.fill("644");
  await submit();
  assert.equal(mode(invoice), 0o644);
  assert.equal(mode(copy), 0o644);

  await select("On disk");
  await select("Archive");
  await click("Actions for Archive");
  await action.click();
  await dialog.getByText("2 folders", { exact: true }).waitFor();
  await digits.fill("755");
  await dialog.getByLabel("Include subfolders and files").check();
  assert(await dialog.getByLabel("Owner enter").isChecked());
  await p.setViewportSize({ width: 320, height: 560 });
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shot("batch-folders");
  await p.setViewportSize({ width: 1344, height: 824 });
  await submit();
  assert.equal(mode("Archive"), 0o755);
  assert.equal(mode("On disk"), 0o755);
  assert.equal(mode("On disk/Nested/plan.txt"), 0o644);
  console.log(
    "File modes, batch edits, mixed selections and stale batches passed",
  );
}
