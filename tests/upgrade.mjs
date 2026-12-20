import assert from "node:assert/strict";

// Keep a tab on a cached shell while a new build is installed. It should
// survive the update and get the new interface on its next normal reload.
export async function checkShellUpdate(page) {
  const worker = await Bun.file("web/src/sw.js").text();
  let version = "previous";
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      if (new URL(request.url).pathname === "/sw.js") {
        return new Response(
          'self.shell=["/"];self.cacheName="pantry-' +
            version +
            '";\n' +
            worker,
          {
            headers: {
              "Content-Type": "text/javascript",
              "Cache-Control": "no-store",
            },
          },
        );
      }
      return new Response(version, {
        headers: { "Content-Type": "text/html", "Cache-Control": "no-store" },
      });
    },
  });
  try {
    await page.goto(server.url.href);
    await page.evaluate(async () => {
      await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    version = "current";
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      await registration.update();
    });
    await page.waitForFunction(
      async () => {
        const keys = await caches.keys();
        return (
          keys.includes("pantry-current") && !keys.includes("pantry-previous")
        );
      },
      undefined,
      { timeout: 5000 },
    );
    assert.equal(await page.locator("body").innerText(), "previous");
    await page.reload();
    assert.equal(await page.locator("body").innerText(), "current");
    console.log("App shell upgrade with an open tab passed");
  } finally {
    await page.close();
    server.stop(true);
  }
}
