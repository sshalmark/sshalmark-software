// Network-only PWA Service Worker (ZERO CACHING policy) - v2
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      if ("caches" in self) {
        const keys = await caches.keys();
        await Promise.all(keys.map((key) => caches.delete(key)));
      }
      await self.clients.claim();
    })()
  );
});

self.addEventListener("fetch", () => {
  // Intentionally do not call event.respondWith(): all requests go straight to the network
});
