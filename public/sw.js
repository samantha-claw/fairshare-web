/*
 * FairShare's service worker (#46).
 *
 * This file exists so that `navigator.serviceWorker.register("/sw.js")` in lib/push-notifications.ts
 * stops throwing. Before it, every push path in the app ended at a generic error: the settings toggle
 * could subscribe the browser and write the row, but nothing could receive a message.
 *
 * It is deliberately small. Push is the only job: no precaching, no offline routing, no workbox. A
 * service worker that caches the app is a decision with its own consequences (stale builds, version
 * skew between tabs) and #46 does not need one - it needs something to deliver a push.
 *
 * Plain JS on purpose: this file is served as-is from /public, outside the TypeScript build, so it
 * must be valid to the browser exactly as committed.
 */

const NOTIFICATION_TAG = "fairshare";

/** The path a notification click should open when the payload does not name one. */
const DEFAULT_PATH = "/dashboard/notifications";

self.addEventListener("install", () => {
  // Take over as soon as the new worker is installed: nothing is cached, so there is no old build to
  // keep serving while a page drains.
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  // A push with no readable payload still happened; showing a generic notification is better than
  // dropping it silently, which would look to the user like the feature is broken again.
  let payload = {};
  try {
    // `json()` returns null for a body of "null", and reading `.title` off null below would throw
    // before the notification shows - the exact silent drop this handler exists to avoid.
    payload = (event.data && event.data.json()) || {};
  } catch {
    payload = { body: event.data ? event.data.text() : "" };
  }
  if (typeof payload !== "object") payload = { body: String(payload) };

  const title = payload.title || "FairShare";
  const options = {
    body: payload.body || "",
    icon: "/icon-192x192.png",
    badge: "/icon-192x192.png",
    // `tag` collapses repeated notifications for the same thing instead of stacking them.
    tag: payload.tag || NOTIFICATION_TAG,
    data: {
      // Only ever a path on this origin. A URL from a push payload is external input, and opening
      // whatever it names would let a sender navigate the user anywhere.
      path: safePath(payload.path),
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = safePath(event.notification.data && event.notification.data.path);

  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of clientList) {
        // Focus a tab that is already open rather than opening a second one.
        if (new URL(client.url).pathname === path && "focus" in client) {
          return client.focus();
        }
      }
      return self.clients.openWindow(path);
    })()
  );
});

self.addEventListener("pushsubscriptionchange", (event) => {
  // The browser rotated the subscription. Re-subscribe with the same key and let the page's next
  // save write the new endpoint; there is no token here to write it with directly.
  event.waitUntil(
    (async () => {
      // Without the old subscription there is no applicationServerKey to subscribe with. Subscribing
      // anyway would produce an endpoint our server has no key for and cannot push to, so the honest
      // thing is to do nothing and let a page with the key re-subscribe.
      if (!event.oldSubscription) return;
      const subscription = await self.registration.pushManager.subscribe(event.oldSubscription.options);
      const clientList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of clientList) {
        client.postMessage({
          type: "push-subscription-changed",
          endpoint: subscription.endpoint,
          // The page needs to know which row to retire. Without it the old endpoint stays in
          // push_subscriptions and every later push goes to an endpoint the browser has dropped.
          previousEndpoint: event.oldSubscription.endpoint,
        });
      }
    })()
  );
});

/**
 * A same-origin path, or the default.
 *
 * This is a parser decision, not a prefix list, and that is the whole point. A prefix check on "/"
 * and "//" misses what the URL parser itself does: it strips ASCII tab, LF and CR anywhere in the
 * input, so "/\t/evil.example/x" survives every prefix test and then resolves to a different origin
 * once a browser parses it. Handing the string to the same parser the browser uses and comparing
 * origins covers tabs, newlines, encoded separators and whatever the spec adds next, by construction.
 *
 * The push payload is written by whoever sends the push, so this is the only thing between it and
 * openWindow.
 */
function safePath(candidate) {
  if (typeof candidate !== "string" || candidate.length === 0) return DEFAULT_PATH;
  try {
    const url = new URL(candidate, self.location.origin);
    if (url.origin !== self.location.origin) return DEFAULT_PATH;
    return url.pathname + url.search + url.hash;
  } catch {
    return DEFAULT_PATH;
  }
}
