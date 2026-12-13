// @vitest-environment jsdom
// #141 — the bell kept its own unread counter, so a row marked read on the notifications page left
// the badge one ahead of the list. The badge is now the list, and the bell follows UPDATEs.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";

const h = vi.hoisted(() => ({
  rows: [] as { id: string; is_read: boolean; type: string; title: string; message: string; created_at: string }[],
  handlers: {} as Record<string, (payload: { new: { id: string; is_read?: boolean } }) => void>,
}));

vi.mock("@/lib/supabase/client", () => {
  const channel = () => {
    const chain = {
      on: (_type: string, filter: { event: string }, callback: (payload: { new: { id: string; is_read?: boolean } }) => void) => {
        h.handlers[filter.event] = callback;
        return chain;
      },
      subscribe: () => chain,
    };
    return chain;
  };
  const client = {
    from: () => ({
      select: () => ({
        eq: () => ({
          order: () => ({
            limit: async () => ({ data: h.rows, error: null }),
          }),
        }),
      }),
    }),
    channel,
    removeChannel: vi.fn(),
  };
  return { createClient: () => client };
});

// The empty-state module pulls in next-intl's navigation entry, which does not resolve in this
// harness; the bell only uses it when the list is empty, which these cases are not.
vi.mock("@/components/ui/empty-states", () => ({
  EmptyState: () => null,
  AgentSplitIllustration: () => null,
}));

import { NotificationBell } from "../components/notification-bell";

const messages = {
  notificationBell: { buttonLabel: "Notifications", title: "Notifications", markAllRead: "Mark all read", close: "Close", emptyTitle: "Nothing here", emptyDescription: "No notifications yet" },
};

const renderBell = () =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <NotificationBell userId="user-1" />
    </NextIntlClientProvider>
  );

const badge = () => screen.getByRole("button", { name: /notifications/i }).textContent;

beforeEach(() => {
  h.handlers = {};
  h.rows = [
    { id: "n-1", is_read: false, type: "friend_request", title: "A", message: "m", created_at: new Date().toISOString() },
    { id: "n-2", is_read: false, type: "friend_request", title: "B", message: "m", created_at: new Date().toISOString() },
  ];
});

afterEach(() => cleanup());

describe("#141 the bell badge follows the list", () => {
  it("counts the unread rows it has", async () => {
    renderBell();
    await waitFor(() => expect(badge()).toContain("2"));
  });

  it("drops when another surface marks one read", async () => {
    renderBell();
    await waitFor(() => expect(badge()).toContain("2"));
    expect(h.handlers.UPDATE).toBeTypeOf("function");
    h.handlers.UPDATE({ new: { id: "n-1", is_read: true } });
    await waitFor(() => expect(badge()).toContain("1"));
  });
});
