import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";

const origin = "https://fairshare.invalid";
const get = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const key = (value: string | Request) => (typeof value === "string" ? value : value.url);
// Read from the worker rather than written here: this file pins the version in one place, and a
// second copy of it in a setup helper is the kind of duplicate that drifts.
const CACHE_NAME = /const CACHE = "([^"]+)";/.exec(get("../public/pwa-worker.js"))?.[1] ?? "";

function setup(seed: Record<string, string> = {}) {
  const events = new Map<string, (event: unknown) => void>();
  // A real cache hands back a fresh response each time, so the fake stores bodies and builds one.
  const store = new Map<string, string>(Object.entries(seed));
  const cache = {
    addAll: vi.fn(async () => {}),
    match: vi.fn(async (value: string | Request) => {
      const body = store.get(key(value));
      return body === undefined ? undefined : new Response(body);
    }),
    put: vi.fn(async (value: string | Request, response: Response) => { store.set(key(value), await response.text()); }),
  };
  const caches = { open: vi.fn(async () => cache), keys: vi.fn(async () => ["other-app", "fairshare-offline-v0", "fairshare-offline-v1", CACHE_NAME]), delete: vi.fn(async () => true) };
  const fetch = vi.fn(async () => new Response("online", { status: 200 }));
  runInNewContext(get("../public/pwa-worker.js"), {
    self: { location: { origin }, addEventListener: events.set.bind(events), skipWaiting: vi.fn(), clients: { claim: vi.fn() } },
    URL, Request, Response, caches, fetch, console, navigator: { onLine: true },
  });
  return { events, cache, caches, fetch, store };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

it("installs only public EN and AR fixtures without cookies, following a redirect instead of failing, and only removes its own stale cache", async () => {
  const { events, cache, caches } = setup();
  let done: Promise<unknown> | undefined;
  const waitUntil = (value: Promise<unknown>) => { done = value; };
  events.get("install")?.({ waitUntil });
  await done;
  expect(cache.addAll).toHaveBeenCalledWith([
    expect.objectContaining({ url: `${origin}/pwa/offline-en.html`, credentials: "omit", redirect: "follow" }),
    expect.objectContaining({ url: `${origin}/pwa/offline-ar.html`, credentials: "omit", redirect: "follow" }),
  ]);
  events.get("activate")?.({ waitUntil });
  await done;
  // Every older version of its own cache goes, and the one it just filled stays: that is the
  // migration a bumped CACHE performs on an installed client.
  expect(caches.delete.mock.calls).toEqual([["fairshare-offline-v0"], ["fairshare-offline-v1"]]);
});

it("only handles same-origin GET navigation and preserves online responses", async () => {
  const { events, fetch } = setup();
  const respondWith = vi.fn<(value: Promise<Response>) => void>();
  for (const request of [
    { url: `${origin}/en`, method: "POST", mode: "navigate" },
    { url: `${origin}/en`, method: "GET", mode: "cors" },
    { url: "https://elsewhere.invalid/", method: "GET", mode: "navigate" },
  ]) events.get("fetch")?.({ request, respondWith });
  expect(respondWith).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  events.get("fetch")?.({ request: { url: `${origin}/en/dashboard`, method: "GET", mode: "navigate" }, respondWith });
  expect((await respondWith.mock.calls[0][0]).status).toBe(200);
});

it("falls back by the path's locale when the network is gone", async () => {
  const { events, fetch } = setup({ "/pwa/offline-en.html": "EN", "/pwa/offline-ar.html": "AR" });
  const respondWith = vi.fn<(value: Promise<Response>) => void>();
  const navigate = (path: string) => events.get("fetch")?.({ request: { url: `${origin}${path}`, method: "GET", mode: "navigate" }, respondWith });
  for (const [path, expected] of [["/ar/dashboard", "AR"], ["/en/dashboard", "EN"], ["/article", "EN"]]) {
    fetch.mockRejectedValueOnce(new TypeError("Offline"));
    navigate(path);
    expect(await (await respondWith.mock.lastCall?.[0])?.text()).toBe(expected);
  }
});

it("remembers the last locale so a pathless offline launch is not forced into English", async () => {
  const { events, fetch, store } = setup({ "/pwa/offline-en.html": "EN", "/pwa/offline-ar.html": "AR" });
  const respondWith = vi.fn<(value: Promise<Response>) => void>();
  const navigate = (path: string) => events.get("fetch")?.({ request: { url: `${origin}${path}`, method: "GET", mode: "navigate" }, respondWith });

  navigate("/ar/dashboard");
  await respondWith.mock.lastCall?.[0];
  await flush();
  expect(store.get(`${origin}/__fairshare-last-locale`)).toBe("ar");

  fetch.mockRejectedValueOnce(new TypeError("Offline"));
  navigate("/");
  expect(await (await respondWith.mock.lastCall?.[0])?.text()).toBe("AR");
});

it("uses English for a pathless offline launch when no locale was ever seen", async () => {
  const { events, fetch } = setup({ "/pwa/offline-en.html": "EN", "/pwa/offline-ar.html": "AR" });
  const respondWith = vi.fn<(value: Promise<Response>) => void>();
  fetch.mockRejectedValueOnce(new TypeError("Offline"));
  events.get("fetch")?.({ request: { url: `${origin}/`, method: "GET", mode: "navigate" }, respondWith });
  expect(await (await respondWith.mock.lastCall?.[0])?.text()).toBe("EN");
});

it("answers the offline fallback with 503 and the cached body, not the cache's own 200", async () => {
  const { events, cache, fetch } = setup({ "/pwa/offline-en.html": "EN", "/pwa/offline-ar.html": "AR" });
  const respondWith = vi.fn<(value: Promise<Response>) => void>();
  const navigate = (path: string) => events.get("fetch")?.({ request: { url: `${origin}${path}`, method: "GET", mode: "navigate" }, respondWith });

  // A cached document as the real cache holds it: the security headers next.config.mjs sets on
  // `/(.*)` travel with the static file, and a body handed back decoded must not claim to be encoded.
  cache.match.mockImplementationOnce(async () => new Response("EN", {
    headers: { "content-type": "text/plain", "x-content-type-options": "nosniff", "content-encoding": "gzip" },
  }));
  fetch.mockRejectedValueOnce(new TypeError("Offline"));
  navigate("/en/does-not-exist");
  const fallback = await respondWith.mock.lastCall?.[0];

  // #179: the user is offline and the path does not exist, so the page must not claim the request
  // succeeded. Same cached document, honest status, a type the browser can render.
  expect(fallback?.status).toBe(503);
  expect(fallback?.headers.get("content-type")).toBe("text/html; charset=utf-8");
  expect(fallback?.headers.get("x-content-type-options")).toBe("nosniff");
  expect(fallback?.headers.get("content-encoding")).toBeNull();
  expect(await fallback?.text()).toBe("EN");

  // A worker with nothing cached still fails the navigation rather than answering 503 with nothing.
  const bare = setup();
  bare.fetch.mockRejectedValueOnce(new TypeError("Offline"));
  const bareRespondWith = vi.fn<(value: Promise<Response>) => void>();
  bare.events.get("fetch")?.({ request: { url: `${origin}/en/does-not-exist`, method: "GET", mode: "navigate" }, respondWith: bareRespondWith });
  expect((await bareRespondWith.mock.lastCall?.[0])?.type).toBe("error");
});

it("declares an installable start path, both icon sizes and a maskable icon", () => {
  const manifest = JSON.parse(get("../public/manifest.json"));
  expect(manifest).toMatchObject({
    scope: "/",
    start_url: "/",
    display: "standalone",
    icons: [
      expect.objectContaining({ sizes: "192x192" }),
      expect.objectContaining({ sizes: "512x512" }),
      expect.objectContaining({ sizes: "512x512", purpose: "maskable" }),
    ],
  });
});

it("states a page that could not be loaded rather than asserting the reader is offline", () => {
  // #740: the worker's `catch` cannot tell a navigation the origin aborted from one made with the
  // network down - both are a rejected `fetch` - so the fallback must not claim to know which
  // happened. It says what it does know and names both causes. The false claim lived in the title
  // and the heading, which is what a reader sees first.
  const documents = [
    {
      path: "../public/pwa/offline-en.html",
      heading: "This page didn\u2019t load",
      address: "check the address",
      privacy: "No account data is stored for offline use.",
      offlineClaim: /offline/i,
    },
    {
      path: "../public/pwa/offline-ar.html",
      heading: "\u062a\u0639\u0630\u0651\u0631 \u062a\u062d\u0645\u064a\u0644 \u0647\u0630\u0647 \u0627\u0644\u0635\u0641\u062d\u0629",
      address: "\u062a\u062d\u0642\u0651\u0642 \u0645\u0646 \u0627\u0644\u0639\u0646\u0648\u0627\u0646",
      privacy: "\u0644\u0627 \u062a\u064f\u062e\u0632\u064e\u0651\u0646 \u0628\u064a\u0627\u0646\u0627\u062a \u062d\u0633\u0627\u0628\u0643 \u0644\u0644\u0627\u0633\u062a\u062e\u062f\u0627\u0645 \u062f\u0648\u0646 \u0627\u062a\u0635\u0627\u0644.",
      offlineClaim: /\u063a\u064a\u0631 \u0645\u062a\u0635\u0644/,
    },
  ];

  for (const { path, heading, address, privacy, offlineClaim } of documents) {
    const html = get(path);
    const title = /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? "";
    const h1 = /<h1>([^<]*)<\/h1>/.exec(html)?.[1] ?? "";

    expect(h1, `${path}: the heading`).toBe(heading);
    expect(title, `${path}: the title must not assert the reader is offline`).not.toMatch(offlineClaim);
    expect(html, `${path}: names the other cause`).toContain(address);
    // The privacy statement is true in both states and is why the fallback can be honest at all.
    expect(html, `${path}: keeps the privacy statement`).toContain(privacy);
  }
});

it("serves a document that does not claim offline when the fetch is rejected while the browser is online", async () => {
  // #740: the deployed origin aborts the stream for a malformed percent segment, and the browser is
  // online while it does. The catch holds one fact - the fetch failed - so the fallback must not
  // consult connectivity first: the failure and the network state are independent.
  //
  // The cache is seeded with the real document rather than a fixture, so this is the join the issue
  // is about in one place: online, aborted, and the text the reader gets is not the offline text.
  const { events, fetch } = setup({ "/pwa/offline-en.html": get("../public/pwa/offline-en.html") });
  const respondWith = vi.fn<(value: Promise<Response>) => void>();
  fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  events.get("fetch")?.({ request: { url: `${origin}/en/dashboard/u/%E0%A4%A`, method: "GET", mode: "navigate" }, respondWith });

  const fallback = await respondWith.mock.lastCall?.[0];
  const html = await fallback?.text();
  expect(fallback?.status).toBe(503);
  expect(/<h1>([^<]*)<\/h1>/.exec(html ?? "")?.[1], "the reader is told they are offline").toBe("This page didn\u2019t load");
});

it("does not consult the browser's connectivity state, which does not describe the failure", () => {
  // The trigger is a rejected fetch, and an origin can reject one while the browser is online
  // (#740). Reading `navigator.onLine` to choose the document would make the copy wrong in exactly
  // the case the issue reports, and the case above would still pass if the gate returned the same
  // document - so the source is asserted directly.
  expect(get("../public/pwa-worker.js")).not.toMatch(/navigator\s*\.\s*onLine/);
});

it("bumps the cache when a fallback document changes, so an installed worker re-installs", () => {
  // #740 follow-up: the browser re-installs a worker only when this script's bytes change, and the
  // two documents are cached once in `install`. A copy change that leaves the cache name alone
  // therefore reaches new visitors only - installed clients keep the old document, which is what
  // happened when #741 changed both documents and not the worker. The version is pinned against a
  // digest of both documents, so the next copy change has to confront the bump instead of shipping
  // late to the people who already installed the app.
  const worker = get("../public/pwa-worker.js");
  expect(/const CACHE = "([^"]+)";/.exec(worker)?.[1], "the cache name the worker migrates with").toBe("fairshare-offline-v2");

  const digest = createHash("sha256")
    .update(get("../public/pwa/offline-en.html"))
    .update(get("../public/pwa/offline-ar.html"))
    .digest("hex")
    .slice(0, 16);
  expect(digest, "the fallback documents changed: bump CACHE in public/pwa-worker.js, then update this digest").toBe("8295ccb27448efed");
});
