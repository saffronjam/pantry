// Capture the real app with a disposable account, never the developer's data.
import {
  cleanup,
  device,
  dir,
  errors,
  reissue,
  start,
  url,
} from "../../tests/fixture.mjs";
import { copyFileSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";

try {
  const media = dir + "/files/";
  for (const name of ["Documents", "Music", "Photos", "Projects"])
    mkdirSync(media + name);
  const files = [
    "alpine.jpg",
    "afterglow.mp3",
    "Bakery.json",
    "coast.mp4",
    "pines.jpg",
    "server.rs",
    "sky.jpg",
    "studio.jpg",
  ];
  const now = new Date("2026-09-19T15:00:00Z");
  for (const [i, name] of files.entries()) {
    if (name === "Bakery.json")
      writeFileSync(
        media + name,
        JSON.stringify(
          {
            name: "Saffronbun",
            batches: [{ id: 1, quantity: 12, name: "Buns" }],
          },
          null,
          2,
        ),
      );
    else if (name === "server.rs")
      writeFileSync(
        media + name,
        'fn main() {\n    let port = 8080;\n    println!("Serving on {port}");\n}\n',
      );
    else copyFileSync("mock/assets/" + name, media + name);
    const time = now.getTime() / 1000 - i * 43200;
    utimesSync(media + name, time, time);
  }

  await start(true);
  const key = reissue();
  const page = await device({
    viewport: { width: 1200, height: 844 },
    deviceScaleFactor: 2,
    timezoneId: "UTC",
    serviceWorkers: "block",
  });
  await page.clock.setFixedTime(now);
  await page.addInitScript(() => localStorage.setItem("pantry.theme", "dark"));
  // Avoid exposing host disk usage and relying on a host H.264 decoder.
  await page.route("**/api/v1/me", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    for (const location of json.locations) {
      location.capacity = 1_000_000_000_000;
      location.free = 628_000_000_000;
    }
    await route.fulfill({ response, json });
  });
  await page.route(/\/thumbnail\?.*coast\.mp4/, (route) =>
    route.fulfill({ path: "mock/assets/coast.jpg" }),
  );
  await page.goto(url);
  await page.getByLabel("First administrator enrollment key").fill(key);
  await page.getByLabel("Username").fill("alex");
  await page.getByLabel("Passkey name").fill("Desktop");
  await page.getByRole("button", { name: "Create passkey" }).click();
  await page.getByRole("button", { name: "Sign in with passkey" }).click();
  await page.locator('[data-theme="dark"] .file-card').last().waitFor();
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => {
    const images = [...document.querySelectorAll(".thumb img")];
    const snippets = [...document.querySelectorAll(".thumb code")];
    return (
      images.length === 5 &&
      images.every((i) => i.naturalWidth > 0) &&
      snippets.length === 2 &&
      snippets.every((el) => el.textContent)
    );
  });
  // Frame the window only in the documentation browser.
  await page.addStyleTag({
    content: `
    html { background: transparent; }
    #root {
      padding: 40px;
      border-radius: 20px;
      background:
        repeating-linear-gradient(90deg, #fff4d917 0 16px, transparent 16px 32px),
        repeating-linear-gradient(0deg, #fff4d917 0 16px, transparent 16px 32px),
        linear-gradient(132deg, #ffbf78, #db6558 54%, #78364a);
    }
    .app, .sidebar { height: calc(100dvh - 80px); }
    .app {
      border-radius: 14px;
      background: var(--canvas);
      box-shadow: 0 12px 24px #41111859, 0 2px 6px #41111833;
    }
  `,
  });
  assert.equal(await page.locator(".file-card").count(), files.length);
  assert.deepEqual(errors, []);
  const png = await page.screenshot({
    animations: "disabled",
    omitBackground: true,
  });
  await Bun.write(import.meta.dir + "/hero.png", png);
} finally {
  await cleanup();
}
