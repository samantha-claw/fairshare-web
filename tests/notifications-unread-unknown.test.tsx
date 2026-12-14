// @vitest-environment jsdom
// #213, follow-up to #209. Two separate things:
//
// 1. When the exact unread-count query fails, the page used to decide whether to show "Mark all
//    read" from the 50 visible rows only. If every visible row was read and an older unread row
//    existed outside the window, the control disappeared even though the bulk action would have
//    reached that row. The count being unknown is now enough to keep the control, and the subtitle
//    stays neutral so no count is implied.
// 2. Two count requests can be in flight at once (a realtime insert schedules a refresh). A stale
//    response must not overwrite a newer one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({
  router: { replace: vi.fn() },
  visible: [] as { id: string; is_read: boolean }[],
  // One resolver per count query, in request order, so a test can settle them out of order.
  pendingCounts: [] as Array<(value: { count: number | null; error: unknown }) => void>,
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
    from: (table: string) => {
      let op = "list";
      const builder = {
        select(_value: string, options?: { count?: string; head?: boolean }) {
          if (options?.count) op = "count";
          return builder;
        },
        eq: () => builder,
        order: () => builder,
        limit: () => builder,
        delete: () => {
          op = "delete";
          return builder;
        },
        update: () => {
          op = "update";
          return builder;
        },
        then(resolve: (value: unknown) => void) {
          if (op === "count") {
            // Held open so the test decides when, and in which order, the counts land.
            return new Promise<void>((settle) => {
              h.pendingCounts.push((value) => {
                resolve(value);
                settle();
              });
            });
          }
          if (op === "update") {
            resolve({ error: null });
            return;
          }
          if (op === "delete") {
            resolve({ data: [], error: null });
            return;
          }
          resolve({
            data:
              table === "notifications"
                ? h.visible.map((n) => ({
                    id: n.id,
                    user_id: user.id,
                    type: "expense",
                    title: `Item ${n.id}`,
                    message: "Fixture",
                    is_read: n.is_read,
                    created_at: "2026-12-10T00:00:00Z",
                    actor_id: null,
                  }))
                : [],
            error: null,
          });
        },
      };
      return builder;
    },
    rpc: async () => ({ data: [] }),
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

beforeEach(() => {
  vi.clearAllMocks();
  h.visible = [];
  h.pendingCounts = [];
  h.events = {};
});
afterEach(cleanup);

describe("#213 the unread total can be unknown", () => {
  it("keeps Mark all read when the count failed and every visible row is read", async () => {
    h.visible = [{ id: "r1", is_read: true }];

    render(<NotificationsPage />);

    // The list has loaded and the count has been asked for.
    await screen.findByText("Item r1");
    await waitFor(() => expect(h.pendingCounts.length).toBeGreaterThan(0));

    await act(async () => {
      h.pendingCounts[0]({ count: null, error: { message: "count unavailable" } });
    });

    // The count is unknown, so the subtitle stays neutral rather than claiming a number...
    expect(screen.getByText("notifications.subtitle")).toBeTruthy();
    // ...and the bulk action is still reachable, because it can reach rows outside the window.
    expect(screen.getByText("notifications.markAllRead")).toBeTruthy();
  });

  it("hides it when the count is known to be zero", async () => {
    h.visible = [{ id: "r1", is_read: true }];

    render(<NotificationsPage />);
    await screen.findByText("Item r1");
    await waitFor(() => expect(h.pendingCounts.length).toBeGreaterThan(0));

    await act(async () => {
      h.pendingCounts[0]({ count: 0, error: null });
    });

    expect(screen.getByText("notifications.allCaughtUp")).toBeTruthy();
    expect(screen.queryByText("notifications.markAllRead")).toBeNull();
  });

  it("keeps it when the count is known to be positive", async () => {
    h.visible = [{ id: "r1", is_read: true }];

    render(<NotificationsPage />);
    await screen.findByText("Item r1");
    await waitFor(() => expect(h.pendingCounts.length).toBeGreaterThan(0));

    await act(async () => {
      h.pendingCounts[0]({ count: 4, error: null });
    });

    expect(screen.getByText("notifications.unread:4")).toBeTruthy();
    expect(screen.getByText("notifications.markAllRead")).toBeTruthy();
  });

  it("ignores a stale count that lands after a newer one", async () => {
    h.visible = [{ id: "r1", is_read: false }];

    render(<NotificationsPage />);
    await screen.findByText("Item r1");
    await waitFor(() => expect(h.pendingCounts.length).toBe(1));

    // A realtime insert schedules the next count, after the page's 250ms debounce.
    act(() => {
      h.events["realtime-notifications-page:INSERT"]?.({
        new: {
          id: "r2",
          user_id: "test-user",
          type: "expense",
          title: "Item r2",
          message: "Fixture",
          is_read: false,
          created_at: "2026-12-11T00:00:00Z",
          actor_id: null,
        },
      });
    });
    await waitFor(() => expect(h.pendingCounts.length).toBe(2), { timeout: 3000 });

    // Newest lands first, the older request second. The older one must not win.
    await act(async () => {
      h.pendingCounts[1]({ count: 5, error: null });
    });
    await act(async () => {
      h.pendingCounts[0]({ count: 9, error: null });
    });

    expect(screen.getByText("notifications.unread:5")).toBeTruthy();
    expect(screen.queryByText("notifications.unread:9")).toBeNull();
  });

  it("still marks everything read from the kept control", async () => {
    h.visible = [{ id: "r1", is_read: true }];

    render(<NotificationsPage />);
    await screen.findByText("Item r1");
    await waitFor(() => expect(h.pendingCounts.length).toBeGreaterThan(0));
    await act(async () => {
      h.pendingCounts[0]({ count: null, error: { message: "count unavailable" } });
    });

    fireEvent.click(screen.getByText("notifications.markAllRead"));

    // The action refreshes the count afterwards; settling it as zero shows the bulk path works.
    await waitFor(() => expect(h.pendingCounts.length).toBeGreaterThan(1));
    await act(async () => {
      h.pendingCounts[1]({ count: 0, error: null });
    });
    expect(screen.getByText("notifications.allCaughtUp")).toBeTruthy();
  });
});
