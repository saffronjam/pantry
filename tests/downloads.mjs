import assert from "node:assert/strict";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";

export async function downloads({ p, btn, click, dir, call }) {
  // Exercise a read-only location and names that need UTF-8 and URL escaping.
  const folder = "Séries #1";
  const root = dir + "/backups/";
  mkdirSync(root + folder + "/Season 1/Empty", { recursive: true });
  const episode = readFileSync("mock/assets/coast.mp4");
  writeFileSync(root + folder + "/Season 1/episode.mp4", episode);
  writeFileSync(root + folder + "/info.txt", "inside");
  writeFileSync(root + "info.txt", "outside");
  const old = new Date("2019-07-09T10:10:01Z");
  utimesSync(root + "info.txt", old, old);
  mkdirSync(root + folder + "/.pantry");
  writeFileSync(root + folder + "/.pantry/private", "hidden");
  symlinkSync(dir + "/data", root + folder + "/link");
  await click("Backups");

  const menu = (name) => p.getByRole("menuitem", { name, exact: true });
  const toggle = (name) =>
    btn("Open " + name).click({ modifiers: ["Control"] });
  async function save(action, expected) {
    const start = Date.now();
    const [download] = await Promise.all([
      p.waitForEvent("download"),
      action(),
    ]);
    const name = download.suggestedFilename();
    if (expected) assert.equal(name, expected);
    else {
      const stamp =
        /^pantry-dl-(\d{4}-\d\d-\d\d)-(\d\d)(\d\d)(\d\d)\.zip$/.exec(name);
      assert(stamp, name);
      const [, day, hour, minute, second] = stamp;
      const localTime = Date.parse(`${day}T${hour}:${minute}:${second}`);
      assert(localTime >= start - 999 && localTime <= Date.now(), name);
    }
    return download;
  }
  async function unpack(action, target, expected) {
    const download = await save(action, expected);
    const path = await download.path();
    const out = dir + "/" + target;
    await new Bun.Archive(Bun.file(path), { format: "zip" }).extract(out);
    const parent = download.suggestedFilename().slice(0, -4);
    assert.deepEqual(readdirSync(out), [parent]);
    const content = out + "/" + parent;
    if (!expected)
      assert(Math.abs(statSync(content).mtimeMs - Date.now()) < 10000);
    return content;
  }
  const tree = [
    "Season 1",
    "Season 1/Empty",
    "Season 1/episode.mp4",
    "info.txt",
  ];
  await click("Actions for " + folder);
  await menu("Download ZIP").waitFor();
  assert.equal(await menu("Edit permissions").count(), 0);
  const zipMenu = () => menu("Download ZIP").click();
  const singleFolder = await unpack(zipMenu, "folder", folder + ".zip");
  const contents = (path) => readdirSync(path, { recursive: true }).sort();
  assert.deepEqual(contents(singleFolder), tree);
  assert.deepEqual(
    readFileSync(singleFolder + "/Season 1/episode.mp4"),
    episode,
  );
  assert.equal(await p.getByText("Preparing ZIP…").count(), 0);

  await toggle("test.txt");
  const button = () => click("Download selection");
  const direct = await save(button, "test.txt");
  assert.equal(readFileSync(await direct.path(), "utf8"), "backup contents");
  await click("Actions for test.txt");
  await menu("Download").waitFor();
  const oneFile = await unpack(zipMenu, "single");
  assert.deepEqual(contents(oneFile), ["test.txt"]);
  assert.equal(readFileSync(oneFile + "/test.txt", "utf8"), "backup contents");
  await toggle("info.txt");
  const release = Promise.withResolvers();
  await p.route(
    "**/api/v1/archives",
    async (route) => {
      await release.promise;
      await route.continue();
    },
    { times: 1 },
  );
  const batch = await unpack(async () => {
    await button();
    await p.waitForTimeout(100);
    assert.equal(await p.getByText("Preparing ZIP…").count(), 0);
    await p.getByText("Preparing ZIP…").waitFor();
    release.resolve();
  }, "batch");
  assert.deepEqual(contents(batch), ["info.txt", "test.txt"]);
  assert.equal(readFileSync(batch + "/info.txt", "utf8"), "outside");
  assert.equal(statSync(batch + "/info.txt").mtimeMs, old.getTime());
  assert.equal(await p.getByText("Preparing ZIP…").count(), 0);

  await toggle("test.txt");
  await toggle(folder);
  await btn("Open " + folder).click({ button: "right" });
  const mixed = await unpack(zipMenu, "mixed");
  assert.deepEqual(readdirSync(mixed).sort(), [folder, "info.txt"]);
  assert.deepEqual(contents(mixed + "/" + folder), tree);
  writeFileSync(root + "info.txt", "changed");
  await button();
  await p
    .getByRole("alert")
    .getByText(/changed/i)
    .waitFor();
  await click("Clear selection");

  await p.getByLabel("Search files and folders").fill("info.txt");
  const matches = btn("Open info.txt");
  await matches.nth(1).waitFor();
  for (const match of await matches.all())
    await match.click({ modifiers: ["Control"] });
  const duplicates = await unpack(button, "duplicates");
  const names = contents(duplicates);
  assert.deepEqual(names, ["info (copy).txt", "info.txt"]);
  assert.deepEqual(
    names.map((name) => readFileSync(duplicates + "/" + name, "utf8")).sort(),
    ["changed", "inside"],
  );
  await click("Clear selection");
  await click("Clear search");
  await btn("Open test.txt").waitFor();

  for (const path of [
    "backups",
    "backups/../media",
    "backups/" + folder + "/.pantry/private",
  ]) {
    assert.equal(
      (await call(p, "archives", "POST", [{ path, version: "stale" }])).status,
      400,
    );
  }
  console.log(
    "Folder, wrapped selections, mixed ZIP and single-file downloads passed",
  );
}
