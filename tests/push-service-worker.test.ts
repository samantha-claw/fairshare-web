// #46 — the app registered a service worker that nothing generated. `public/sw.js` did not exist, was
// gitignored, and the PWA plugin that would have produced it was declared and never wired, so
// `registerServiceWorker()` threw and every push path ended in a generic error.
//
// The first version of this file grepped the source for `openWindow(path)` and called that proof. It
// was not: the vulnerable `safePath` passed that check, because grepping for the shape of a call says
// nothing about what the function returns. So this version runs the shipped file: the whole worker is
// built with `new Function` against a fake `self`, its handlers are fired with real event objects, and
// the assertions are about what the code does. jsdom cannot run a service worker, but it can run this
// file, and that is the difference between coverage and the appearance of it.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const workerPath = join(root, "public", "sw.js");
const ORIGIN = "https://app.fairshare.test";

type Listener = (event: any) => void;

interface Harness {
  listeners: Record<string, Listener>;
  shown: { title: string; options: any }[];
  subscribed: any[];
  opened: string[];
  posted: any[];
  windowClients: { url: string; focus?: () => void; postMessage: (m: any) => void }[];
}

function loadWorker(): Harness {
  const source = readFileSync(workerPath, "utf8");
  const listeners: Record<string, Listener> = {};
  const shown: { title: string; options: any }[] = [];
  const subscribed: any[] = [];
  const opened: string[] = [];
  const posted: any[] = [];
  const windowClients: { url: string; focus?: () => void; postMessage: (m: any) => void }[] = [];

  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: Listener) => {
      listeners[type] = fn;
    },
    skipWaiting: () => {},
    registration: {
      showNotification: async (title: string, options: any) => {
        shown.push({ title, options });
      },
      pushManager: {
        subscribe: async (options: any) => {
          subscribed.push(options);
          return { endpoint: `${ORIGIN}/new-endpoint` };
        },
      },
    },
    clients: {
      claim: async () => {},
      matchAll: async () => windowClients,
      openWindow: async (url: string) => {
        opened.push(url);
        return null;
      },
    },
  };

  // The worker is plain JS served as-is from /public, so it is evaluated exactly as shipped.
  new Function("self", source)(self);
  return { listeners, shown, subscribed, opened, posted, windowClients };
}

/** Fire a handler and wait for the work it registered. */
async function fire(h: Harness, type: string, event: any): Promise<void> {
  const waits: Promise<unknown>[] = [];
  const listener = h.listeners[type];
  expect(listener, `the worker must listen for "${type}"`).toBeTypeOf("function");
  listener({ ...event, waitUntil: (p: Promise<unknown>) => waits.push(p) });
  await Promise.all(waits);
}

function pushEvent(data: unknown) {
  return {
    data: data === undefined ? null : { json: () => data, text: () => String(data) },
  };
}

describe("#46 the service worker the app registers exists and ships", () => {
  it("is in public/, which is where /sw.js is served from", () => {
    expect(existsSync(workerPath)).toBe(true);
  });

  it("is not ignored by git, or it would exist locally and not in the build", () => {
    const lines = readFileSync(join(root, ".gitignore"), "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"));
    expect(lines).not.toContain("**/public/sw.js");
    expect(lines).not.toContain("public/sw.js");
    expect(lines).not.toContain("/public/sw.js");
  });

  it("registers at the path the app asks for", () => {
    const registration = readFileSync(join(root, "lib", "push-notifications.ts"), "utf8");
    expect(registration).toMatch(/serviceWorker\.register\(\s*["']\/sw\.js["']/);
    expect(existsSync(join(root, "public", "sw.js"))).toBe(true);
  });
});

describe("#46 a push payload cannot choose where a click goes", () => {
  // Every one of these resolves against the origin through the parser a browser uses. The tab and
  // newline cases are the ones a prefix list misses, because the parser strips those characters
  // before it decides what the URL is.
  const hostile = [
    "//evil.example/x",
    "/\\evil.example/x",
    "/\t/evil.example/x",
    "/\n/evil.example/x",
    "/\r/evil.example/x",
    "https://evil.example/x",
    "javascript:alert(1)",
    "",
  ];

  it.each(hostile)("refuses %j and falls back to the app's own path", async (payloadPath) => {
    const h = loadWorker();
    await fire(h, "push", pushEvent({ title: "FairShare", path: payloadPath }));
    expect(h.shown).toHaveLength(1);
    expect(h.shown[0].options.data.path).toBe("/dashboard/notifications");
  });

  // A bare relative path is not a hole: the parser resolves it against our own origin, so it stays a
  // same-origin path. Asserted rather than assumed, because "resolves somewhere on our origin" is the
  // property that matters, not whether the string began with a slash.
  it("resolves a relative path onto our own origin", async () => {
    const h = loadWorker();
    await fire(h, "push", pushEvent({ path: "evil.example/x" }));
    expect(h.shown[0].options.data.path).toBe("/evil.example/x");
  });

  it.each(["/dashboard", "/dashboard/notifications?tab=push#top"])(
    "keeps the same-origin path %j",
    async (payloadPath) => {
      const h = loadWorker();
      await fire(h, "push", pushEvent({ title: "FairShare", path: payloadPath }));
      expect(h.shown[0].options.data.path).toBe(payloadPath);
    }
  );

  it("opens the sanitised path and never a raw payload value", async () => {
    const h = loadWorker();
    await fire(h, "notificationclick", {
      notification: { close: () => {}, data: { path: "/\t/evil.example/x" } },
    });
    expect(h.opened).toEqual(["/dashboard/notifications"]);
  });

  it("opens a legitimate path as given", async () => {
    const h = loadWorker();
    await fire(h, "notificationclick", {
      notification: { close: () => {}, data: { path: "/dashboard/friends" } },
    });
    expect(h.opened).toEqual(["/dashboard/friends"]);
  });
});

describe("#46 a push always shows something", () => {
  it("shows a notification for a JSON body of null instead of throwing", async () => {
    const h = loadWorker();
    await fire(h, "push", pushEvent(null));
    expect(h.shown).toHaveLength(1);
    expect(h.shown[0].title).toBe("FairShare");
  });

  it("shows a notification when there is no payload at all", async () => {
    const h = loadWorker();
    await fire(h, "push", pushEvent(undefined));
    expect(h.shown).toHaveLength(1);
  });

  it("uses the title and body it is given", async () => {
    const h = loadWorker();
    await fire(h, "push", pushEvent({ title: "New friend", body: "Sam accepted" }));
    expect(h.shown[0].title).toBe("New friend");
    expect(h.shown[0].options.body).toBe("Sam accepted");
  });
});

describe("#46 a rotated subscription is handled honestly", () => {
  it("does not subscribe without the application server key", async () => {
    // Subscribing with no key would produce an endpoint our server cannot push to. Doing nothing is
    // the honest outcome; a page holding the key re-subscribes.
    const h = loadWorker();
    await fire(h, "pushsubscriptionchange", { oldSubscription: null });
    expect(h.subscribed).toHaveLength(0);
  });

  it("re-subscribes with the old options and tells an open page which row to retire", async () => {
    const h = loadWorker();
    const options = { userVisibleOnly: true, applicationServerKey: "key" };
    const posts: any[] = [];
    h.windowClients.push({
      url: `${ORIGIN}/dashboard`,
      postMessage: (message: any) => posts.push(message),
    });

    await fire(h, "pushsubscriptionchange", {
      oldSubscription: { options, endpoint: `${ORIGIN}/old-endpoint` },
    });

    expect(h.subscribed).toEqual([options]);
    // The page cannot reconcile without the endpoint that was replaced: the old row would survive
    // and every later push would go to an endpoint the browser has dropped.
    expect(posts).toEqual([
      {
        type: "push-subscription-changed",
        endpoint: `${ORIGIN}/new-endpoint`,
        previousEndpoint: `${ORIGIN}/old-endpoint`,
      },
    ]);
  });
});

describe("#46 this is not a PWA", () => {
  it("never touches the cache API", () => {
    // Precaching is a decision with its own consequences - stale builds, version skew between tabs -
    // and #46 needs something to deliver a push, not a PWA. If someone adds it, this failing is the
    // prompt to decide it deliberately.
    const source = readFileSync(workerPath, "utf8");
    expect(source).not.toMatch(/caches\.(open|match|add|addAll)\s*\(/);
    expect(source).not.toMatch(/importScripts\s*\(/);
  });
});
