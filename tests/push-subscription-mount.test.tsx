// @vitest-environment jsdom
// #240, the half #322 could not fix: after a refused delete the browser really did unsubscribe, so a
// reload initialised the toggle from the browser alone and showed "off" while the server still held
// the row and still pushed to a dead endpoint. The screen asserted a state the server did not have,
// one visit after the refusal that created it.
//
// These pin the rule rather than the render: `initialStateFor` is the decision, the component tests
// are the two states that can only be seen through the screen.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const ME = "11111111-2222-3333-4444-555555555555";
const BROWSER_ENDPOINT = "https://push.example.test/subscription/browser";
const ORPHAN_ENDPOINT = "https://push.example.test/subscription/orphan";

const h = vi.hoisted(() => ({
  subscription: null as { endpoint: string } | null,
  serverRows: [] as { endpoint: string }[],
  serverReadError: null as null | { message: string },
  deleteResult: { data: [{ endpoint: "x" }], error: null } as { data: unknown; error: unknown },
  deleted: [] as unknown[],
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
    if (!h.subscription) return false;
    h.subscription = null;
    return true;
  },
  subscribeToPush: async () => null,
  showTestNotification: () => {},
}));

vi.mock("@/lib/supabase/client", () => {
  const makeChain = () => {
    const chain: Record<string, unknown> = {};
    let filters: { method: string; args: unknown[] }[] = [];
    for (const method of ["select", "eq", "insert", "upsert", "single", "maybeSingle"]) {
      chain[method] = (...args: unknown[]) => {
        filters.push({ method, args });
        return chain;
      };
    }
    chain.delete = (...args: unknown[]) => {
      filters.push({ method: "delete", args });
      return chain;
    };
    (chain as { then?: unknown }).then = (resolve: (v: unknown) => unknown) => {
      const byUser = filters.some((f) => f.method === "eq" && f.args[0] === "user_id");
      if (byUser) {
        return Promise.resolve({
          data: h.serverReadError ? null : h.serverRows,
          error: h.serverReadError,
        }).then(resolve);
      }
      const deletedByEndpoint = filters.find((f) => f.method === "eq" && f.args[0] === "endpoint");
      if (deletedByEndpoint) h.deleted.push(deletedByEndpoint.args[1]);
      return Promise.resolve(h.deleteResult).then(resolve);
    };
    return chain;
  };

  return {
    createClient: () => ({
      auth: { getUser: async () => ({ data: { user: { id: ME } } }) },
      from: () => makeChain(),
    }),
  };
});

import { NotificationSettings, initialStateFor } from "@/components/notification-settings";

beforeEach(() => {
  h.subscription = null;
  h.serverRows = [];
  h.serverReadError = null;
  h.deleteResult = { data: [{ endpoint: "x" }], error: null };
  h.deleted = [];
});

afterEach(cleanup);

describe("#240 the toggle starts where the server is", () => {
  it("is on when the server still holds the row, even though the browser unsubscribed", async () => {
    // Exactly the reload after a refused delete.
    h.subscription = null;
    h.serverRows = [{ endpoint: ORPHAN_ENDPOINT }];

    render(<NotificationSettings />);

    // The assertion the bug failed: off was shown while the row was alive.
    await waitFor(() => expect(screen.getByLabelText("disableAria")).toBeTruthy());
    expect(screen.queryByLabelText("enableAria")).toBeNull();
  });

  it("turning it off then deletes the row the server still has", async () => {
    h.subscription = null;
    h.serverRows = [{ endpoint: ORPHAN_ENDPOINT }];

    render(<NotificationSettings />);
    fireEvent.click(await screen.findByLabelText("disableAria"));

    await waitFor(() => expect(h.deleted).toContain(ORPHAN_ENDPOINT));
  });

  it("is off when this browser is subscribed but the server has no row for it", async () => {
    // The app is not registered, so nothing would be delivered. Turning it on re-registers.
    h.subscription = { endpoint: BROWSER_ENDPOINT };
    h.serverRows = [];

    render(<NotificationSettings />);

    await waitFor(() => expect(screen.getByLabelText("enableAria")).toBeTruthy());
    expect(screen.queryByLabelText("disableAria")).toBeNull();
  });

  it("falls back to the browser when the server read fails, rather than inventing an answer", async () => {
    h.subscription = { endpoint: BROWSER_ENDPOINT };
    h.serverReadError = { message: "network" };

    render(<NotificationSettings />);

    await waitFor(() => expect(screen.getByLabelText("disableAria")).toBeTruthy());
  });
});

describe("#240 the rule, on its own", () => {
  it("follows the four states", () => {
    expect(initialStateFor({ browserEndpoint: BROWSER_ENDPOINT, serverEndpoints: [BROWSER_ENDPOINT] }))
      .toEqual({ subscribed: true, unsyncedEndpoint: null });
    expect(initialStateFor({ browserEndpoint: BROWSER_ENDPOINT, serverEndpoints: [] }))
      .toEqual({ subscribed: false, unsyncedEndpoint: null });
    expect(initialStateFor({ browserEndpoint: null, serverEndpoints: [ORPHAN_ENDPOINT] }))
      .toEqual({ subscribed: true, unsyncedEndpoint: ORPHAN_ENDPOINT });
    expect(initialStateFor({ browserEndpoint: null, serverEndpoints: [] }))
      .toEqual({ subscribed: false, unsyncedEndpoint: null });
  });

  it("does not claim on or off when the server could not be read", () => {
    expect(initialStateFor({ browserEndpoint: BROWSER_ENDPOINT, serverEndpoints: null }))
      .toEqual({ subscribed: true, unsyncedEndpoint: null });
    expect(initialStateFor({ browserEndpoint: null, serverEndpoints: null }))
      .toEqual({ subscribed: false, unsyncedEndpoint: null });
  });
});
