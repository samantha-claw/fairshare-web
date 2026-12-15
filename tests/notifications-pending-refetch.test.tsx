// @vitest-environment jsdom
// #176: the realtime handler for a notification INSERT prepended the card but never touched the
// pending-request index, so a friend request that arrived while the list was open could render as
// "This request is no longer pending." until a friendships event or a refetch corrected it.
//
// LEAD ruled option 1: refetch the pending list on every friend_request INSERT, accepting one extra
// RPC per notification for every user with the list open. These pin that it happens for a friend
// request and does not happen for anything else, which is the half of the cost that was accepted.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({
  router: { replace: vi.fn() },
  rpcCalls: [] as string[],
  events: {} as Record<string, (payload: { new: unknown }) => void>,
}));

vi.mock("next/navigation", () => ({ useRouter: () => h.router }));
vi.mock("@/i18n/navigation", () => ({ useRouter: () => h.router, Link: "a" }));
vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string, params?: { count: number }) =>
    params ? `${key}:${params.count}` : key,
}));
vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ success: vi.fn(), info: vi.fn(), error: vi.fn() }),
}));

vi.mock("@/lib/supabase/client", () => {
  const user = { id: "test-user" };
  const client = {
    auth: {
      getUser: async () => ({ data: { user } }),
      getSession: async () => ({ data: { session: { user } } }),
    },
    from: () => {
      let op = "list";
      const builder = {
        select: () => builder,
        eq: () => builder,
        order: () => builder,
        limit: () => builder,
        update: () => {
          op = "update";
          return builder;
        },
        delete: () => {
          op = "delete";
          return builder;
        },
        then(resolve: (value: unknown) => void) {
          if (op === "update") return resolve({ error: null });
          if (op === "delete") return resolve({ data: [], error: null });
          resolve({ data: [], error: null });
        },
      };
      return builder;
    },
    rpc: async (name: string) => {
      h.rpcCalls.push(name);
      return { data: [], error: null };
    },
    channel: (name: string) => {
      const channel = {
        on(_type: string, filter: { event: string }, fn: (payload: { new: unknown }) => void) {
          h.events[`${name}:${filter.event}`] = fn;
          return channel;
        },
        subscribe: () => channel,
      };
      return channel;
    },
    removeChannel: vi.fn(),
  };
  return { createClient: () => client };
});

import NotificationsPage from "@/app/[locale]/dashboard/notifications/page";

const notification = (type: string, id: string) => ({
  id,
  user_id: "test-user",
  type,
  title: `Item ${id}`,
  message: "Fixture",
  is_read: false,
  created_at: "2026-12-14T09:00:00Z",
  actor_id: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  h.rpcCalls = [];
  h.events = {};
});
afterEach(cleanup);

const pendingCalls = () => h.rpcCalls.filter((name) => name === "get_incoming_friend_requests").length;

const INSERT_HANDLER = "realtime-notifications-page:INSERT";

/**
 * #271: the handler is registered by the page's subscription effect, which can land after the mount
 * fetch. Firing it through an optional call meant a handler that was not there yet did nothing at
 * all, and the test failed a fifth of the time with "expected 1 to be 2". Waiting for the handler and
 * then calling it directly makes that case a missing subscription rather than a silent no-op.
 */
async function fireInsert(payload: { new: unknown }) {
  await waitFor(() => expect(h.events[INSERT_HANDLER]).toBeTypeOf("function"));
  act(() => {
    h.events[INSERT_HANDLER](payload);
  });
}

describe("#176 a friend request arriving while the list is open", () => {
  it("refetches the pending list when a friend_request notification arrives", async () => {
    render(<NotificationsPage />);
    await waitFor(() => expect(pendingCalls()).toBeGreaterThan(0));
    const before = pendingCalls();

    await fireInsert({ new: notification("friend_request", "n1") });

    await waitFor(() => expect(pendingCalls()).toBe(before + 1));
    expect(await screen.findByText("Item n1")).toBeTruthy();
  });

  it("does not spend a request on a notification that is not a friend request", async () => {
    render(<NotificationsPage />);
    await waitFor(() => expect(pendingCalls()).toBeGreaterThan(0));
    const before = pendingCalls();

    await fireInsert({ new: notification("expense", "n2") });

    expect(await screen.findByText("Item n2")).toBeTruthy();
    // Give the handler a turn to run anything it was going to run.
    await act(async () => {
      await Promise.resolve();
    });
    expect(pendingCalls()).toBe(before);
  });
});
