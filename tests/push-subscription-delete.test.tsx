// @vitest-environment jsdom
// #240 — the push-subscription delete treated "no error" as "deleted". PostgREST answers a DELETE
// that matches no row with error: null, so a refused delete passed as success while the server kept
// pushing to an endpoint the browser had already dropped.
//
// [UI]'s review found the second half of it: when the server refused, the catch still flipped the
// toggle to off, so the screen ended in exactly the state the issue names — off, with the row alive
// on the server and a message that faded after four seconds. These tests assert the state the user
// ends in, not only the sentence they read: the toggle has to end where the server is, the failure
// has to stay on screen, and the next attempt has to finish the job.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({
  endpoint: "https://push.example.test/subscription/abc",
  from: vi.fn(),
  // Every resolved chain, so a test can assert the delete asked for the rows it affected and which
  // endpoint it acted on.
  calls: [] as { methods: string[]; args: { method: string; args: unknown[] }[] }[],
  // The browser's own subscription. A refused delete leaves the browser unsubscribed, which is why a
  // retry has nothing to read from it.
  subscription: { endpoint: "https://push.example.test/subscription/abc" } as {
    endpoint: string;
  } | null,
  // What the DELETE returns when it asks for its affected rows. Without `.select()` the mock answers
  // with no body at all, so dropping the guard fails a test rather than passing one.
  deleteResult: { data: [{ endpoint: "https://push.example.test/subscription/abc" }], error: null } as {
    data: unknown;
    error: unknown;
  },
  // What the re-read finds when the delete matched nothing.
  remaining: [] as unknown[],
  // #240: what the mount's read of `push_subscriptions` finds. The toggle now starts from the server,
  // so these tests need the browser's endpoint registered there or there is no toggle to click.
  serverRows: [] as { endpoint: string }[],
}));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));

vi.mock("@/lib/push-notifications", () => ({
  isPushSupported: () => true,
  getPermissionState: () => "granted",
  getCurrentSubscription: async () => h.subscription,
  unsubscribeFromPush: async () => {
    // The real helper reports false when the browser has no subscription left.
    if (!h.subscription) return false;
    h.subscription = null;
    return true;
  },
  subscribeToPush: async () => null,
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

import { NotificationSettings, messageFades } from "@/components/notification-settings";

type Call = { method: string; args: unknown[] };

function makeChain() {
  const calls: Call[] = [];
  const chain: Record<string, unknown> = {};

  for (const method of ["select", "eq", "delete", "insert", "upsert", "single", "maybeSingle"]) {
    chain[method] = (...args: unknown[]) => {
      calls.push({ method, args });
      return chain;
    };
  }

  (chain as { then?: unknown }).then = (resolve: (value: unknown) => unknown) => {
    const methods = calls.map((c) => c.method);
    h.calls.push({ methods, args: calls });

    if (methods.includes("delete")) {
      const result = methods.includes("select") ? h.deleteResult : { data: null, error: null };
      return Promise.resolve(result).then(resolve);
    }

    // A read filtered by `user_id` is the mount asking the server what it holds; anything else is the
    // re-read of the row the delete failed to remove.
    const byUser = calls.some((c) => c.method === "eq" && c.args[0] === "user_id");
    return Promise.resolve({ data: byUser ? h.serverRows : h.remaining, error: null }).then(resolve);
  };

  return chain;
}

/** The endpoint the last delete acted on, from the chain's own recorded filters. */
function deletedEndpoint() {
  const deleted = h.calls.filter((call) => call.methods.includes("delete")).at(-1);
  const filter = deleted?.args.find(
    (call) => call.method === "eq" && call.args[0] === "endpoint"
  );
  return filter?.args[1];
}

async function turnNotificationsOff() {
  render(<NotificationSettings />);

  // The toggle only appears once the mount read says the browser is subscribed.
  const toggle = await screen.findByLabelText("disableAria");
  fireEvent.click(toggle);
}

beforeEach(() => {
  h.from.mockReset();
  h.calls = [];
  h.subscription = { endpoint: h.endpoint };
  h.deleteResult = { data: [{ endpoint: h.endpoint }], error: null };
  h.remaining = [];
  // The toggle starts from the server now, so the browser's endpoint has to be registered there for
  // these tests to have a toggle to click at all.
  h.serverRows = [{ endpoint: h.endpoint }];
  h.from.mockImplementation(() => makeChain());
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("#240 delete the push subscription, as the user sees it", () => {
  it("says notifications are disabled when the row was actually deleted", async () => {
    await turnNotificationsOff();

    await waitFor(() => expect(screen.getByText("disabled")).toBeTruthy());
    expect(screen.queryByText("errorDisable")).toBeNull();
    // Off, and the toggle offers to turn them back on.
    expect(screen.getByLabelText("enableAria")).toBeTruthy();
  });

  it("says it could not be disabled when the delete was refused and the row is still there", async () => {
    // Zero rows deleted and the row survives: the server would keep pushing to an endpoint this
    // browser has dropped, so the toggle must not claim the job is done.
    h.deleteResult = { data: [], error: null };
    h.remaining = [{ endpoint: h.endpoint }];

    await turnNotificationsOff();

    await waitFor(() => expect(screen.getByText("errorDisable")).toBeTruthy());
    expect(screen.queryByText("disabled")).toBeNull();
  });

  it("leaves the toggle saying on when the server refused, because the server still has the row", async () => {
    // [UI]'s finding: the browser really did unsubscribe, but the row is alive on the server, so the
    // switch has to end where the server is rather than where the user clicked.
    h.deleteResult = { data: [], error: null };
    h.remaining = [{ endpoint: h.endpoint }];

    await turnNotificationsOff();

    await waitFor(() => expect(screen.getByText("errorDisable")).toBeTruthy());
    expect(screen.getByLabelText("disableAria")).toBeTruthy();
    expect(screen.queryByLabelText("enableAria")).toBeNull();
  });

  it("never lets the failure fade, because the state it explains is still on screen", async () => {
    // jsdom keeps the exiting node under AnimatePresence, so a timer assertion on the rendered
    // message would pass whether or not the rule is right. The rule is pinned instead: only a success
    // line is cleared by the four-second timer.
    expect(messageFades({ type: "success" })).toBe(true);
    expect(messageFades({ type: "error" })).toBe(false);
    expect(messageFades(null)).toBe(false);

    h.deleteResult = { data: [], error: null };
    h.remaining = [{ endpoint: h.endpoint }];

    await turnNotificationsOff();
    await waitFor(() => expect(screen.getByText("errorDisable")).toBeTruthy());
    expect(screen.getByLabelText("disableAria")).toBeTruthy();
  });

  it("finishes the job on the next attempt, deleting the endpoint the refusal left behind", async () => {
    h.deleteResult = { data: [], error: null };
    h.remaining = [{ endpoint: h.endpoint }];

    await turnNotificationsOff();
    await waitFor(() => expect(screen.getByText("errorDisable")).toBeTruthy());

    // The browser has no subscription now, so the retry can only work from the remembered endpoint.
    expect(h.subscription).toBeNull();
    h.deleteResult = { data: [{ endpoint: h.endpoint }], error: null };
    h.calls = [];

    fireEvent.click(screen.getByLabelText("disableAria"));

    await waitFor(() => expect(screen.getByText("disabled")).toBeTruthy());
    expect(deletedEndpoint()).toBe(h.endpoint);
    expect(screen.getByLabelText("enableAria")).toBeTruthy();
  });

  it("says notifications are disabled when the row was already gone", async () => {
    h.deleteResult = { data: [], error: null };
    h.remaining = [];

    await turnNotificationsOff();

    await waitFor(() => expect(screen.getByText("disabled")).toBeTruthy());
    expect(screen.queryByText("errorDisable")).toBeNull();
  });

  it("asks the delete for the rows it affected", async () => {
    // The affected rows are the only read that reports what the DELETE itself did, so the guard is
    // the delete asking for them. Without it the write reports nothing and every delete looks empty.
    await turnNotificationsOff();

    await waitFor(() => expect(screen.getByText("disabled")).toBeTruthy());

    const deleted = h.calls.find((call) => call.methods.includes("delete"));
    expect(deleted?.methods).toContain("select");
  });

  it.each(["en", "ar"])("has the messages it uses in the %s catalog", async (locale) => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const messages = JSON.parse(
      readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8")
    );
    expect(typeof messages.notificationSettings.disabled, `${locale}: disabled`).toBe("string");
    expect(typeof messages.notificationSettings.errorDisable, `${locale}: errorDisable`).toBe(
      "string"
    );
    expect(typeof messages.notificationSettings.disableAria, `${locale}: disableAria`).toBe(
      "string"
    );
  });
});
