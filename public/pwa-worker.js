/* FairShare's offline cache contains only the two public, static fallback documents. */
const CACHE = "fairshare-offline-v1";
const PREFIX = "fairshare-offline-";
const OFFLINE = { en: "/pwa/offline-en.html", ar: "/pwa/offline-ar.html" };

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(Object.values(OFFLINE).map((path) => new Request(new URL(path, self.location.origin), {
      credentials: "omit", redirect: "error", cache: "reload",
    })));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || request.mode !== "navigate" || url.origin !== self.location.origin) return;
  // Preserve every online response (including errors and redirects). Do not cache personalized pages.
  event.respondWith(fetch(request).catch(async () => {
    const path = /^\/ar(?:\/|$)/.test(url.pathname) ? OFFLINE.ar : OFFLINE.en;
    const cache = await caches.open(CACHE);
    return (await cache.match(path)) ?? Response.error();
  }));
});
