self.addEventListener("install", (e) =>
  // Make a complete new shell available on reload, even with other tabs open.
  // Never force a reload over a transfer or a pending dialog.
  e.waitUntil(
    caches
      .open(self.cacheName)
      .then((c) => c.addAll(self.shell))
      .then(() => self.skipWaiting()),
  ),
);
self.addEventListener("activate", (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("pantry-") && k !== self.cacheName)
            .map((k) => caches.delete(k)),
        ),
      ),
  ),
);
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (
    url.origin !== location.origin ||
    e.request.method !== "GET" ||
    !self.shell.includes(url.pathname) ||
    url.search
  )
    return;
  e.respondWith(
    caches
      .open(self.cacheName)
      .then((c) => c.match(e.request).then((hit) => hit || fetch(e.request))),
  );
});
