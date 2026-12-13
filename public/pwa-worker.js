/* FairShare's offline cache contains only the two public, static fallback documents. */
const CACHE = "fairshare-offline-v1";
const PREFIX = "fairshare-offline-";
const OFFLINE = { en: "/pwa/offline-en.html", ar: "/pwa/offline-ar.html" };
// #139 — "/" carries no locale, and the middleware that normally picks one needs a network. The
// worker remembers the last locale it saw on a navigation and uses it when the path has none.
const LOCALE_KEY = "/__fairshare-last-locale";
const LOCALES = ["en", "ar"];

function localeFromPath(pathname) {
  const match = /^\/(en|ar)(?:\/|$)/.exec(pathname);
  return match ? match[1] : null;
}

function localeUrl() {
  return new URL(LOCALE_KEY, self.location.origin).href;
}

async function rememberLocale(cache, locale) {
  const stored = await cache.match(localeUrl());
  if (stored && (await stored.text()).trim() === locale) return;
  await cache.put(localeUrl(), new Response(locale));
}

async function lastLocale(cache) {
  const stored = await cache.match(localeUrl());
  const value = stored ? (await stored.text()).trim() : "";
  return LOCALES.includes(value) ? value : null;
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // `follow` rather than `error`: a fallback path that starts redirecting must not fail the
    // worker install and quietly take offline support with it.
    await cache.addAll(Object.values(OFFLINE).map((path) => new Request(new URL(path, self.location.origin), {
      credentials: "omit", redirect: "follow", cache: "reload",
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

  const locale = localeFromPath(url.pathname);

  event.respondWith((async () => {
    // Preserve every online response (including errors and redirects). Do not cache personalized
    // pages; the only thing written here is the locale of a navigation the browser already made.
    try {
      const response = await fetch(request);
      if (locale) {
        caches.open(CACHE).then((cache) => rememberLocale(cache, locale)).catch(() => {});
      }
      return response;
    } catch {
      const cache = await caches.open(CACHE);
      const chosen = locale ?? (await lastLocale(cache)) ?? "en";
      return (await cache.match(OFFLINE[chosen])) ?? Response.error();
    }
  })());
});
