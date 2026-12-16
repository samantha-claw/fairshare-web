// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import NotificationsPage from "@/app/[locale]/dashboard/notifications/page";
import { useFriends } from "@/hooks/use-friends";

const h = vi.hoisted(() => ({
  router: { replace: vi.fn() }, success: vi.fn(), info: vi.fn(), error: vi.fn(),
  count: 0 as number | null,
  deleted: [] as { id: string }[],
  selects: [] as { table: string; value: string; options?: unknown }[],
  limits: [] as number[],
  events: {} as Record<string, (event: { new: { id: string; is_read: boolean } }) => void>,
  countError: false,
}));
vi.mock("next/navigation", () => ({ useRouter: () => h.router }));
vi.mock("@/i18n/navigation", () => ({ useRouter: () => h.router, usePathname: () => "/dashboard/friends", Link: "a" }));
vi.mock("next-intl", () => ({ useLocale: () => "en", useTranslations: () =>
  (key: string, params?: { count: number }) => params ? `${key}:${params.count}` : key,
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ success: h.success, info: h.info, error: h.error }) }));
vi.mock("@/lib/supabase/client", () => {
  const user = { id: "test-user" };
  const client = {
    auth: { getUser: async () => ({ data: { user } }), getSession: async () => ({ data: { session: { user } } }) },
    from: (table: string) => {
      let op = "list";
      const builder = {
        select(value: string, options?: { count?: string; head?: boolean }) {
          h.selects.push({ table, value, options });
          if (options?.count) op = "count";
          return builder;
        },
        eq: () => builder, order: () => builder,
        limit: (n: number) => { h.limits.push(n); return builder; },
        delete: () => { op = "delete"; return builder; },
        update: () => { op = "update"; return builder; },
        then(resolve: (value: unknown) => void) {
          if (op === "count") resolve({ count: h.count, error: h.countError ? { message: "unavailable" } : null });
          else if (op === "delete") resolve({ data: h.deleted, error: null });
          else if (op === "update") { h.count = 0; resolve({ error: null }); }
          else resolve({ data: table === "notifications" ? [{ id: "r1", user_id: user.id,
            type: "expense", title: "Read item", message: "Fixture", is_read: true,
            created_at: "2026-12-10T00:00:00Z", actor_id: null }] : [], error: null });
        },
      };
      return builder;
    },
    rpc: async (name: string) => ({ data: name === "get_incoming_friend_requests" ? [{ request_id: "r2", sender_id: "s1" }] : [] }),
    channel: (name: string) => {
      const channel = {
        on(_type: string, filter: { event: string }, fn: typeof h.events[string]) {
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

beforeEach(() => {
  vi.clearAllMocks(); h.count = 0; h.countError = false; h.deleted = []; h.selects.length = 0; h.limits.length = 0; h.events = {};
});
afterEach(cleanup);

describe("notification feedback", () => {
  it("shows unseen unread items in the total without expanding the list, and can mark them read", async () => {
    h.count = 7;
    render(<NotificationsPage />);
    await screen.findByText("notifications.unread:7");
    expect(screen.getByText("Read item")).toBeTruthy();
    expect(h.limits).toEqual([50]);
    expect(h.selects).toContainEqual({ table: "notifications", value: "id", options: { count: "exact", head: true } });
    fireEvent.click(screen.getByText("notifications.markAllRead"));
    await screen.findByText("notifications.allCaughtUp");
  });

  it("refreshes the global count after a remote update", async () => {
    h.count = 3;
    render(<NotificationsPage />);
    await screen.findByText("notifications.unread:3");
    h.count = 2;
    act(() => h.events["realtime-notifications-page:UPDATE"]({ new: { id: "outside-window", is_read: true } }));
    await screen.findByText("notifications.unread:2");
  });

  it("does not claim all caught up when the exact count fails", async () => {
    h.countError = true;
    render(<NotificationsPage />);
    await screen.findByText("notifications.subtitle");
    expect(screen.queryByText("notifications.allCaughtUp")).toBeNull();
  });

  it.each([[[], false], [[{ id: "r2" }], true]] as const)("reports the outcome of the guarded decline", async (rows, declined) => {
    h.deleted = [...rows];
    const { result } = renderHook(() => useFriends());
    await waitFor(() => expect(result.current.pendingRequests).toHaveLength(1));
    await act(() => result.current.handleDeclineRequest("r2"));
    expect(h.selects).toContainEqual({ table: "friendships", value: "id", options: undefined });
    expect(result.current.pendingRequests).toHaveLength(0);
    expect(h.success.mock.calls).toEqual(declined ? [["friends.declined"]] : []);
    expect(h.info.mock.calls).toEqual(declined ? [] : [["requestNoLongerPending"]]);
  });
});
