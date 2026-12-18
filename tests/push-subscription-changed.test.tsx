// @vitest-environment jsdom
// #46 piece-2, client half — the browser can rotate a push subscription whenever it likes. The
// service worker re-subscribes and posts `push-subscription-changed` to every open page; before this
// nothing listened, so `push_subscriptions` kept the endpoint the browser had dropped and every later
// push went into a void while the settings toggle still said on.
//
// The listener is driven here the way the browser drives it: a real `message` event on a real
// EventTarget standing in for `navigator.serviceWorker`. The assertions are about the rows that end
// up in the database, not about whether an event handler exists.
//
// It is mounted in `PwaInstallRegistrar`, which the root layout renders on every page, because a
// rotation usually happens with the settings page closed - a listener there would cover the one case
// where the defect is least likely. These tests render the registrar, not the settings component.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({
  previous: "https://push.example.test/subscription/old",
  current: "https://push.example.test/subscription/new",
  subscription: null as { endpoint: string; toJSON: () => unknown } | null,
  from: vi.fn(),
  calls: [] as { method: string; args: unknown[] }[][],
  deleteResult: { data: [{ endpoint: "https://push.example.test/subscription/old" }], error: null } as {
    data: unknown;
    error: unknown;
  },
  remaining: [] as unknown[],
}));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));

vi.mock("@/lib/push-notifications", () => ({
  isPushSupported: () => true,
  getPermissionState: () => "granted",
  getCurrentSubscription: async () => h.subscription,
  subscribeToPush: async () => null,
  unsubscribeFromPush: async () => true,
  showTestNotification: () => {},
}));

vi.mock("@/lib/supabase/client", () => {
  const client = {
    auth: {
      getUser: async () => ({ data: { user: { id: "11111111-2222-3333-4444-555555555555" } } }),
    },
    from: h.from,
  };
  return { createClient: () => client };
});

import { PwaInstallRegistrar } from "@/components/pwa/pwa-install";

function makeChain() {
  const calls: { method: string; args: unknown[] }[] = [];
  const chain: Record<string, unknown> = {};

  for (const method of ["select", "eq", "delete", "insert", "upsert", "single", "maybeSingle"]) {
    chain[method] = (...args: unknown[]) => {
      calls.push({ method, args });
      return chain;
    };
  }

  (chain as { then?: unknown }).then = (resolve: (value: unknown) => unknown) => {
    h.calls.push(calls);
    const methods = calls.map((c) => c.method);
    if (methods.includes("delete")) {
      return Promise.resolve(methods.includes("select") ? h.deleteResult : { data: null, error: null }).then(resolve);
    }
    return Promise.resolve({ data: h.remaining, error: null }).then(resolve);
  };

  return chain;
}

function liveSubscription(endpoint: string) {
  return {
    endpoint,
    toJSON: () => ({
      endpoint,
      keys: { p256dh: "p256dh-key", auth: "auth-key" },
    }),
  } as unknown as PushSubscription;
}

/** A real EventTarget, so the component's addEventListener/removeEventListener are the browser's. */
let serviceWorker: EventTarget;

function postWorkerMessage(data: unknown) {
  serviceWorker.dispatchEvent(new MessageEvent("message", { data }));
}

describe("#46 the listener is mounted on every page, not just the settings page", () => {
  it("is rendered by the root layout", () => {
    // The wiring, not the behaviour: a rotation is a background event that usually happens with the
    // settings page closed, so the component that listens has to be one the root layout mounts.
    const layout = readFileSync(join(process.cwd(), "app", "layout.tsx"), "utf8");
    expect(layout).toMatch(/PwaInstallRegistrar/);
    expect(layout).toMatch(/<PwaInstallRegistrar\s*\/>/);
  });

  it("is not mounted from the settings component", () => {
    // The settings page is where the toggle is, not where the worker is. A listener there covers the
    // one case where a rotation is least likely.
    const settings = readFileSync(
      join(process.cwd(), "components", "notification-settings.tsx"),
      "utf8"
    );
    expect(settings).not.toMatch(/addEventListener\(\s*["']message["']/);
  });
});

describe("#46 a rotated push subscription is written back to the server", () => {
  beforeEach(() => {
    h.calls = [];
    h.subscription = liveSubscription(h.current);
    h.from.mockImplementation(() => makeChain());
    h.deleteResult = { data: [{ endpoint: h.previous }], error: null };
    h.remaining = [];
    serviceWorker = new EventTarget();
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      get: () => serviceWorker,
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
  });

  it("stores the endpoint the browser actually holds and retires the one it replaced", async () => {
    render(<PwaInstallRegistrar />);

    postWorkerMessage({
      type: "push-subscription-changed",
      endpoint: h.current,
      previousEndpoint: h.previous,
    });

    await waitFor(() => {
      const upsert = h.calls.find((calls) => calls.some((c) => c.method === "upsert"));
      expect(upsert, "the new endpoint must be written").toBeTruthy();
    });

    const upsert = h.calls.find((calls) => calls.some((c) => c.method === "upsert"))!;
    const upsertCall = upsert.find((c) => c.method === "upsert")!;
    expect(upsertCall.args[0]).toMatchObject({
      endpoint: h.current,
      p256dh: "p256dh-key",
      auth: "auth-key",
    });

    await waitFor(() => {
      const del = h.calls.find((calls) => calls.some((c) => c.method === "delete"));
      expect(del, "the replaced endpoint must be retired").toBeTruthy();
    });

    const del = h.calls.find((calls) => calls.some((c) => c.method === "delete"))!;
    const eq = del.find((c) => c.method === "eq")!;
    expect(eq.args).toEqual(["endpoint", h.previous]);
  });

  it("trusts the browser over the message: a stale endpoint in the payload is not written", async () => {
    // The message says the browser now holds `stale`, but the PushManager says otherwise. The row
    // written is the one the browser can actually receive on.
    h.subscription = liveSubscription(h.current);
    render(<PwaInstallRegistrar />);

    postWorkerMessage({
      type: "push-subscription-changed",
      endpoint: "https://push.example.test/subscription/stale",
      previousEndpoint: h.previous,
    });

    await waitFor(() => {
      expect(h.calls.some((calls) => calls.some((c) => c.method === "upsert"))).toBe(true);
    });
    const upsert = h.calls.find((calls) => calls.some((c) => c.method === "upsert"))!;
    expect(upsert.find((c) => c.method === "upsert")!.args[0]).toMatchObject({ endpoint: h.current });
  });

  it("retires the row when the browser rotated to nothing", async () => {
    h.subscription = null;
    render(<PwaInstallRegistrar />);

    postWorkerMessage({
      type: "push-subscription-changed",
      endpoint: h.previous,
      previousEndpoint: h.previous,
    });

    await waitFor(() => {
      expect(h.calls.some((calls) => calls.some((c) => c.method === "delete"))).toBe(true);
    });
    // And it must not write a subscription the browser does not have.
    expect(h.calls.some((calls) => calls.some((c) => c.method === "upsert"))).toBe(false);
  });

  it("ignores messages that are not a subscription change", async () => {
    render(<PwaInstallRegistrar />);

    postWorkerMessage({ type: "something-else", endpoint: h.current });
    postWorkerMessage("not an object");
    postWorkerMessage(null);
    postWorkerMessage({ type: "push-subscription-changed" });

    // Give any handler that wrongly acted a turn to run before asserting nothing happened.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const wrote = h.calls.filter((calls) =>
      calls.some((call) => call.method === "upsert" || call.method === "delete")
    );
    expect(wrote).toEqual([]);
  });

  it("does not throw out of the event handler when the write fails", async () => {
    h.from.mockImplementation(() => {
      const chain = makeChain();
      (chain as { then?: unknown }).then = (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: null, error: { message: "refused" } }).then(resolve);
      return chain;
    });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<PwaInstallRegistrar />);

    postWorkerMessage({
      type: "push-subscription-changed",
      endpoint: h.current,
      previousEndpoint: h.previous,
    });

    await waitFor(() => expect(consoleError).toHaveBeenCalled());
    // The registrar renders nothing and must not throw out of the event handler: the page around it
    // is unaffected, which is the property that matters for something mounted in the root layout.
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining("reconciling a rotated subscription failed"),
      expect.anything()
    );
    consoleError.mockRestore();
  });
});
