const SHELL_CACHE = "drive-photos-shell-v5";
const THUMB_CACHE = "drive-photos-thumbs-v1";
const MAX_CACHED_THUMBS = 100; // ~2 MB max; older thumbnails evict as you scroll
const SHELL_ASSETS = [
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/apple-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== SHELL_CACHE && key !== THUMB_CACHE)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

async function trimThumbCache(cache) {
  const keys = await cache.keys();
  if (keys.length > MAX_CACHED_THUMBS) {
    const removeCount = keys.length - MAX_CACHED_THUMBS;
    await Promise.all(keys.slice(0, removeCount).map((k) => cache.delete(k)));
  }
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET") return;

  // Cache lightweight grid thumbnails by pathname (ignoring rotating S3 query signatures)
  if (url.pathname.includes("/thumbs/") && url.pathname.endsWith(".webp")) {
    const cacheKey = new Request(`${url.origin}${url.pathname}`);
    event.respondWith(
      caches.open(THUMB_CACHE).then(async (cache) => {
        const cached = await cache.match(cacheKey);
        if (cached) return cached;
        const response = await fetch(event.request);
        if (response.ok) {
          cache.put(cacheKey, response.clone()).then(() => trimThumbCache(cache));
        }
        return response;
      })
    );
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  // Network-first for HTML pages
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request).catch(() => caches.match("/"))
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then(
      (cached) =>
        cached ||
        fetch(event.request).then((response) => {
          if (response.ok && url.pathname.startsWith("/_next/static/")) {
            const copy = response.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
    )
  );
});
