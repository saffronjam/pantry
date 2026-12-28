import assert from "node:assert/strict";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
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
    return await download.path();
  }
  async function unpack(action, target, expected) {
    const path = await save(action, expected);
    const out = dir + "/" + target;
    await new Bun.Archive(Bun.file(path), { format: "zip" }).extract(out);
    return readdirSync(out, { recursive: true }).sort();
  }
  const tree = [
    folder,
    folder + "/Season 1",
    folder + "/Season 1/Empty",
    folder + "/Season 1/episode.mp4",
    folder + "/info.txt",
  ];
  await click("Actions for " + folder);
  assert.deepEqual(
    await unpack(() => menu("Download ZIP").click(), "folder", folder + ".zip"),
    tree,
  );
  assert.deepEqual(
    readFileSync(dir + "/folder/" + folder + "/Season 1/episode.mp4"),
    episode,
  );
  assert.equal(await p.getByText("Preparing ZIP…").count(), 0);

  await toggle("test.txt");
  const button = () => click("Download selection");
  assert.equal(
    readFileSync(await save(button, "test.txt"), "utf8"),
    "backup contents",
  );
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
  const flat = await unpack(async () => {
    await button();
    await p.waitForTimeout(100);
    assert.equal(await p.getByText("Preparing ZIP…").count(), 0);
    await p.getByText("Preparing ZIP…").waitFor();
    release.resolve();
  }, "flat");
  assert.deepEqual(flat, ["info.txt", "test.txt"]);
  assert.equal(readFileSync(dir + "/flat/info.txt", "utf8"), "outside");
  assert.equal(await p.getByText("Preparing ZIP…").count(), 0);

  await toggle("test.txt");
  await toggle(folder);
  await btn("Open " + folder).click({ button: "right" });
  assert.deepEqual(await unpack(() => menu("Download ZIP").click(), "mixed"), [
    ...tree,
    "info.txt",
  ]);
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
  const names = await unpack(button, "duplicates");
  assert.deepEqual(names, ["info (copy).txt", "info.txt"]);
  assert.deepEqual(
    names
      .map((name) => readFileSync(dir + "/duplicates/" + name, "utf8"))
      .sort(),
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
    "Folder, flat selection, mixed ZIP and single-file downloads passed",
  );
}
