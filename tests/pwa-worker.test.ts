import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";

const origin = "https://fairshare.invalid";
const get = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
function setup() {
  const events = new Map<string, (event: unknown) => void>();
  const cache = { addAll: vi.fn(async () => {}), match: vi.fn(async (url: string) => new Response(url)) };
  const caches = { open: vi.fn(async () => cache), keys: vi.fn(async () => ["other-app", "fairshare-offline-v0", "fairshare-offline-v1"]), delete: vi.fn(async () => true) };
  const fetch = vi.fn(async () => new Response("not found", { status: 404 }));
  runInNewContext(get("../public/pwa-worker.js"), {
    self: { location: { origin }, addEventListener: events.set.bind(events), skipWaiting: vi.fn(), clients: { claim: vi.fn() } },
    URL, Request, Response, caches, fetch,
  });
  return { events, cache, caches, fetch };
}

it("installs only public EN and AR fixtures without cookies, and only removes its own stale cache", async () => {
  const { events, cache, caches } = setup();
  let done: Promise<unknown> | undefined;
  const waitUntil = (value: Promise<unknown>) => { done = value; };
  events.get("install")?.({ waitUntil });
  await done;
  expect(cache.addAll).toHaveBeenCalledWith([expect.objectContaining({ url: `${origin}/pwa/offline-en.html`, credentials: "omit" }), expect.objectContaining({ url: `${origin}/pwa/offline-ar.html`, credentials: "omit" })]);
  events.get("activate")?.({ waitUntil });
  await done;
  expect(caches.delete.mock.calls).toEqual([["fairshare-offline-v0"]]);
});

it("only handles same-origin GET navigation, preserving online responses and falling back by locale on network loss", async () => {
  const { events, cache, fetch } = setup();
  const respondWith = vi.fn<(value: Promise<Response>) => void>();
  const navigate = (path: string) => events.get("fetch")?.({ request: { url: `${origin}${path}`, method: "GET", mode: "navigate" }, respondWith });
  for (const request of [
    { url: `${origin}/en`, method: "POST", mode: "navigate" },
    { url: `${origin}/en`, method: "GET", mode: "cors" },
    { url: "https://elsewhere.invalid/", method: "GET", mode: "navigate" },
  ]) events.get("fetch")?.({ request, respondWith });
  expect(respondWith).not.toHaveBeenCalled();
  navigate("/ar/dashboard");
  expect((await respondWith.mock.calls[0][0]).status).toBe(404);
  expect(cache.match).not.toHaveBeenCalled();
  for (const [path, language] of [["/ar/dashboard", "ar"], ["/en/dashboard", "en"], ["/article", "en"]]) {
    fetch.mockRejectedValueOnce(new TypeError("Offline"));
    navigate(path);
    await respondWith.mock.lastCall?.[0];
    expect(cache.match).toHaveBeenLastCalledWith(`/pwa/offline-${language}.html`);
  }
});

it("declares an installable start path and both icon sizes", () => {
  expect(JSON.parse(get("../public/manifest.json"))).toMatchObject({ scope: "/", start_url: "/", display: "standalone", icons: [expect.objectContaining({ sizes: "192x192" }), expect.objectContaining({ sizes: "512x512" })] });
});
