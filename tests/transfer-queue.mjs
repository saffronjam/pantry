import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { Database } from "bun:sqlite";

export async function transferQueue({
  p,
  btn,
  click,
  dir,
  chooseFiles,
  myFiles,
  shot,
  call,
}) {
  const configure = (concurrentUploads) =>
    call(p, "server-settings", "POST", { concurrentUploads });
  assert.equal((await configure(0)).status, 400);
  assert.equal((await configure(7)).status, 400);
  assert.equal((await call(p, "server-settings")).data.concurrentUploads, 3);
  const settings = p.getByRole("dialog", { name: "Server settings" });
  async function openSettings() {
    await click("Settings");
    await p.getByRole("menuitem", { name: "Server settings" }).click();
    await settings.waitFor();
  }
  async function setLimit(n) {
    await settings.getByText(String(n), { exact: true }).click();
    await click("Save");
    await settings.waitFor({ state: "detached" });
  }
  const file = (n) => ({
    name: "Sample " + n + ".txt",
    mimeType: "text/plain",
    buffer: Buffer.from("sample " + n),
  });
  const table = p.locator('table[aria-label="Transfers"]');
  const group = (name) => table.locator('tbody[aria-label="' + name + '"]');
  const names = (name) => group(name).locator("strong").allTextContents();
  const gate = Promise.withResolvers();
  const intercept = async (route) => {
    if (route.request().method() === "PATCH") await gate.promise;
    await route.continue().catch(() => {});
  };
  await p.route("**/api/v1/transfers/*", intercept);
  try {
    await chooseFiles.setInputFiles([1, 2, 3, 4].map(file));
    await chooseFiles.setInputFiles([5, 6].map(file));
    await click("Transfers");
    for (const n of [1, 2, 3]) await btn("Pause " + file(n).name).waitFor();
    assert.deepEqual(
      await names("Active"),
      [1, 2, 3].map((n) => file(n).name),
    );
    assert.deepEqual(
      await names("Pending"),
      [4, 5, 6].map((n) => file(n).name),
    );
    assert.deepEqual(
      await table
        .locator("tbody")
        .evaluateAll((nodes) =>
          nodes.map((el) => el.getAttribute("aria-label")),
        )
        .then((titles) => [...titles.slice(0, 2), titles.at(-1)]),
      ["Active", "Pending", "Completed"],
    );
    await p.getByText(/3 active · 3 pending/).waitFor();
    await shot("pendingTransfers");
    await click("Cancel Sample 5.txt");
    assert.deepEqual(await names("Pending"), ["Sample 4.txt", "Sample 6.txt"]);
    const pending = group("Pending").getByRole("button", { name: /^Pending/ });
    await pending.click();
    assert.equal(await pending.getAttribute("aria-expanded"), "false");
    assert.deepEqual(await names("Pending"), []);
    await pending.click();
    await openSettings();
    assert(await settings.getByRole("radio", { name: "3" }).isChecked());
    assert(await btn("Save").isDisabled());
    await shot("serverSettings");
    const saveGate = Promise.withResolvers();
    const interceptSave = async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await saveGate.promise;
      await route.fulfill({ status: 403, json: { error: "Access denied" } });
    };
    await p.route("**/api/v1/server-settings", interceptSave);
    try {
      await settings.getByText("4", { exact: true }).click();
      await click("Save");
      await settings.getByText("Saving…").waitFor();
      assert.equal((await names("Active")).length, 3);
      assert(await btn("Cancel").isDisabled());
    } finally {
      saveGate.resolve();
      await p.unroute("**/api/v1/server-settings", interceptSave);
    }
    await settings.getByText("Access denied").waitFor();
    assert.equal((await names("Active")).length, 3);
    await setLimit(4);
    await btn("Pause Sample 4.txt").waitFor();
    await openSettings();
    await setLimit(1);
    assert.equal((await names("Active")).length, 4);
    await click("Pause Sample 2.txt");
    await btn("Resume Sample 2.txt").waitFor();
    assert.deepEqual(await names("Pending"), ["Sample 6.txt"]);
    await click("Resume Sample 2.txt");
    assert.deepEqual(await names("Pending"), ["Sample 6.txt", "Sample 2.txt"]);
    assert.equal(await table.getByText("Sample 2.txt").count(), 1);
    await p.setViewportSize({ width: 390, height: 840 });
    assert(
      await p
        .locator("main")
        .evaluate((el) => el.scrollWidth === el.clientWidth),
    );
    await shot("mobilePendingTransfers");
    await p.setViewportSize({ width: 1344, height: 824 });
  } finally {
    gate.resolve();
    await p.unroute("**/api/v1/transfers/*", intercept);
  }
  for (const n of [1, 2, 3, 4, 6])
    await btn("Dismiss " + file(n).name).waitFor();
  for (const n of [1, 2, 3, 4, 6])
    assert.equal(
      readFileSync(dir + "/media/" + file(n).name, "utf8"),
      "sample " + n,
    );
  assert.equal(await table.getByText("Sample 5.txt").count(), 0);
  assert(!existsSync(dir + "/media/Sample 5.txt"));

  // An old resumable upload must not get pushed off the list by history.
  const paused = await call(p, "transfers", "POST", {
    dest: "media/Paused.txt",
    size: 5,
  });
  const db = new Database(dir + "/data/pantry.db");
  db.run(
    `WITH RECURSIVE items(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM items WHERE n<205)
    INSERT INTO transfers
    SELECT 'history-' || n,owner,'','media/Finished-' || n,1,1,'done',updated,epoch,''
    FROM transfers,items WHERE id=?`,
    [paused.data.id],
  );
  db.close();
  await p.reload();
  await btn("Cancel Paused.txt").waitFor();
  await btn("Next completed page").waitFor();
  assert.equal((await names("Completed")).length, 200);
  const delayed = Promise.withResolvers();
  await p.route(
    "**/api/v1/transfers?page=1",
    async (route) => {
      await delayed.promise;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await click("Next completed page");
    await table.getByText("Loading…").waitFor();
    assert.equal((await names("Completed")).length, 200);
  } finally {
    delayed.resolve();
  }
  await btn("Dismiss Finished-1").waitFor();
  await btn("Cancel Paused.txt").waitFor();
  await click("Previous completed page");
  await btn("Dismiss Finished-205").waitFor();
  await click("Cancel Paused.txt");
  await openSettings();
  assert(await settings.getByRole("radio", { name: "1" }).isChecked());
  await click("Cancel");
  await myFiles.click();
  await btn("Open Bakery.json").waitFor();
  // A regular account uses the saved limit and retains its write grant.
  const role = new Database(dir + "/data/pantry.db");
  try {
    role.run("UPDATE users SET admin=0 WHERE name='alex'");
    await p.reload();
    await btn("Open Bakery.json").waitFor();
    await click("Settings");
    await p.getByRole("menuitem", { name: "Account settings" }).waitFor();
    assert.equal(
      await p.getByRole("menuitem", { name: "Server settings" }).count(),
      0,
    );
    await p.keyboard.press("Escape");
    assert.equal((await configure(6)).status, 403);
    assert.equal(
      (
        await call(p, "server-settings", "POST", {
          defaultPermissions: { source: "parent" },
        })
      ).status,
      403,
    );
    assert.equal((await call(p, "me")).data.concurrentUploads, 1);
    await chooseFiles.setInputFiles(file(7));
    await p.getByText("Uploaded Sample 7.txt", { exact: true }).waitFor();
    assert.equal(readFileSync(dir + "/media/Sample 7.txt", "utf8"), "sample 7");
  } finally {
    role.run("UPDATE users SET admin=1 WHERE name='alex'");
    role.close();
  }
  await p.reload();
  await btn("Open Bakery.json").waitFor();
  console.log(
    "Transfer grouping, pending cancellation, history and admin upload limits passed",
  );
}
