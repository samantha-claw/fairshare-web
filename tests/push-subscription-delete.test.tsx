// @vitest-environment jsdom
// #240 — the push-subscription delete treated "no error" as "deleted". PostgREST answers a DELETE
// that matches no row with error: null, so a refused delete passed as success while the server kept
// pushing to an endpoint the browser had already dropped.
//
// These tests render the real settings component and assert what the user would see: the success
// line only when the row is actually gone, and the failure line when it is still on the server.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({
  endpoint: "https://push.example.test/subscription/abc",
  from: vi.fn(),
  // Every resolved chain, so a test can assert the delete asked for the rows it affected.
  calls: [] as { methods: string[] }[],
  // What the DELETE returns when it asks for its affected rows. Without `.select()` the mock answers
  // with no body at all, so dropping the guard fails a test rather than passing one.
  deleteResult: { data: [{ endpoint: "https://push.example.test/subscription/abc" }], error: null } as {
    data: unknown;
    error: unknown;
  },
  // What the re-read finds when the delete matched nothing.
  remaining: [] as unknown[],
}));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));

vi.mock("@/lib/push-notifications", () => ({
  isPushSupported: () => true,
  getPermissionState: () => "granted",
  getCurrentSubscription: async () => ({ endpoint: h.endpoint }),
  unsubscribeFromPush: async () => true,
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

import { NotificationSettings } from "@/components/notification-settings";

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
    h.calls.push({ methods });

    if (methods.includes("delete")) {
      const result = methods.includes("select") ? h.deleteResult : { data: null, error: null };
      return Promise.resolve(result).then(resolve);
    }

    // The re-read of the row the delete failed to remove.
    return Promise.resolve({ data: h.remaining, error: null }).then(resolve);
  };

  return chain;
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
  h.deleteResult = { data: [{ endpoint: h.endpoint }], error: null };
  h.remaining = [];
  h.from.mockImplementation(() => makeChain());
});

afterEach(() => {
  cleanup();
});

describe("#240 delete the push subscription, as the user sees it", () => {
  it("says notifications are disabled when the row was actually deleted", async () => {
    await turnNotificationsOff();

    await waitFor(() => expect(screen.getByText("disabled")).toBeTruthy());
    expect(screen.queryByText("errorDisable")).toBeNull();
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
