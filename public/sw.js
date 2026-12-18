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
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data ? event.data.text() : "" };
  }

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
      const subscription = await self.registration.pushManager.subscribe(
        event.oldSubscription ? event.oldSubscription.options : { userVisibleOnly: true }
      );
      const clientList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of clientList) {
        client.postMessage({ type: "push-subscription-changed", endpoint: subscription.endpoint });
      }
    })()
  );
});

/**
 * A same-origin path, or the default. Anything absolute, protocol-relative or with a scheme is
 * refused: the notification payload is written by whoever sends the push.
 */
function safePath(candidate) {
  if (typeof candidate !== "string" || candidate.length === 0) return DEFAULT_PATH;
  if (!candidate.startsWith("/")) return DEFAULT_PATH;
  if (candidate.startsWith("//")) return DEFAULT_PATH;
  if (candidate.includes("\\")) return DEFAULT_PATH;
  return candidate;
}
