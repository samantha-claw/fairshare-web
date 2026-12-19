// @vitest-environment jsdom
// #364 — past 1,000 unread notifications, the bulk update marks every row read on the server but
// Supabase returns at most 1,000 rows for a response, so the client only learns about a prefix of
// them. Before this fix the screen applied that prefix, re-read the count as 0, and rendered
// "You're all caught up" over rows still showing their unread dot until the page was reloaded.
//
// Two levels, because the bug lived in the wiring and not only in the decision:
//   1. `bulkReadIsComplete` decides whether the returned ids account for what was unread.
//   2. The page, rendered against a scripted client, has to re-read the window when they do not -
//      which is the half the #362 review flagged as untested, since those cases drove the lib only.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const ME = "11111111-2222-3333-4444-555555555555";

const h = vi.hoisted(() => ({
  /** Rows the window read hands back, replaced after the bulk mark to model the server's truth. */
  window: [] as Array<Record<string, unknown>>,
  windowReads: 0,
  unread: 3,
  updateReturns: [] as Array<{ id: string }>,
  /** When set, the window read fails with this, the way PostgREST would report it. */
  windowError: null as null | { message: string },
}));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));

// The router object is hoisted: a fresh object per call would change the page's effect dependency
// on every render and re-run its load loop.
const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
  useRouter: () => router,
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock("@/lib/supabase/client", () => {
  const notificationBuilder = () => {
    const state = { op: "select", count: false as boolean | string, head: false };
    const chain: Record<string, unknown> = {
      select: (_cols?: unknown, opts?: { count?: string; head?: boolean }) => {
        if (opts?.count) state.count = true;
        if (opts?.head) state.head = true;
        return chain;
      },
      update: () => {
        state.op = "update";
        return chain;
      },
      eq: () => chain,
      order: () => chain,
      limit: () => chain,
      then: (resolve: (value: unknown) => unknown) => {
        if (state.op === "update") {
          h.unread = 0;
          return Promise.resolve({ data: h.updateReturns, error: null }).then(resolve);
        }
        if (state.count) return Promise.resolve({ count: h.unread, error: null }).then(resolve);
        h.windowReads += 1;
        if (h.windowError) return Promise.resolve({ data: null, error: h.windowError }).then(resolve);
        return Promise.resolve({ data: h.window, error: null }).then(resolve);
      },
    };
    return chain;
  };

  const client = {
    auth: {
      getUser: async () => ({ data: { user: { id: ME } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    from: () => notificationBuilder(),
    rpc: async () => ({ data: [], error: null }),
    channel: () => {
      const channel = { on: () => channel, subscribe: () => channel };
      return channel;
    },
    removeChannel: () => {},
  };
  return { createClient: () => client };
});

import NotificationsPage from "@/app/[locale]/dashboard/notifications/page";
import { bulkReadIsComplete } from "@/lib/notification-reads";

const row = (id: string, isRead: boolean) => ({
  id,
  user_id: ME,
  type: "expense_added",
  title: "Title",
  message: "Message",
  is_read: isRead,
  created_at: new Date("2026-12-19T09:00:00Z").toISOString(),
  actor_id: null,
  actor: null,
});

afterEach(() => {
  cleanup();
  h.window = [];
  h.windowReads = 0;
  h.unread = 3;
  h.updateReturns = [];
  h.windowError = null;
});

describe("#364 whether the ids a bulk mark returned account for what was unread", () => {
  it("is complete when every unread row came back", () => {
    expect(bulkReadIsComplete(3, 3)).toBe(true);
    expect(bulkReadIsComplete(4, 3)).toBe(true);
  });

  it("is not complete when the returned ids are a prefix of the unread set", () => {
    expect(bulkReadIsComplete(1, 3)).toBe(false);
  });

  it("is not complete when the count could not be read, because nothing proves the set is whole", () => {
    expect(bulkReadIsComplete(5, null)).toBe(false);
  });

  it("is complete when nothing was marked, since there is nothing to reconcile", () => {
    expect(bulkReadIsComplete(0, 3)).toBe(true);
  });
});

describe("#364 the page re-reads the window when the update returns a truncated set", () => {
  it("re-reads the list after a bulk mark that came back short, and the dots clear from the server", async () => {
    // Three unread on screen, one id returned: the truncated case.
    h.window = [row("n1", false), row("n2", false), row("n3", false)];
    h.updateReturns = [{ id: "n1" }];

    render(<NotificationsPage />);

    // The window is read once on mount, and the unread count has to have landed before the click:
    // the decision compares the returned ids against that count.
    await waitFor(() => expect(h.windowReads).toBe(1));
    const before = await screen.findAllByTitle("notifications.markAsRead");
    expect(before).toHaveLength(3);
    await screen.findByText("notifications.unread");

    // After the bulk mark the server has marked all three read, so a re-read shows them read.
    h.window = [row("n1", true), row("n2", true), row("n3", true)];

    fireEvent.click(screen.getByText("notifications.markAllRead"));

    await waitFor(() => expect(h.windowReads).toBe(2));
    await waitFor(() => expect(screen.queryAllByTitle("notifications.markAsRead")).toHaveLength(0));
  });

  it("does not re-read the list when the returned ids account for every unread row", async () => {
    h.window = [row("n1", false), row("n2", false)];
    h.unread = 2;
    h.updateReturns = [{ id: "n1" }, { id: "n2" }];

    render(<NotificationsPage />);
    await waitFor(() => expect(h.windowReads).toBe(1));
    await screen.findAllByTitle("notifications.markAsRead");
    await screen.findByText("notifications.unread");

    fireEvent.click(screen.getByText("notifications.markAllRead"));

    // The ids covered the unread set, so the screen is patched and no extra read is made.
    await waitFor(() => expect(screen.queryAllByTitle("notifications.markAsRead")).toHaveLength(0));
    expect(h.windowReads).toBe(1);
  });

  it("logs what the server said when the window read fails, not only that it failed", async () => {
    // Extracting the window read must not cost the diagnostic: the inline query used to print the
    // PostgREST error, and a bare "Failed to fetch notifications" would hide the reason.
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    h.windowError = { message: "permission denied for table notifications" };

    render(<NotificationsPage />);

    await waitFor(() =>
      expect(errorSpy).toHaveBeenCalledWith("Failed to fetch notifications:", h.windowError)
    );
    errorSpy.mockRestore();
  });
});
