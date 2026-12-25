// @vitest-environment jsdom
// #662: the adapter reads DB's `activity_feed`, which returns `jsonb` - `{ as_of, rows }`. These hold
// the one failure that photographs well: a payload shaped like a table comes back as an array,
// `array.rows` is `undefined`, and the page renders its empty state with no error at all. A test that
// passes on both an empty feed and a broken one is decoration, so each case here is paired with the
// state it must NOT be confused with.
import { cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, client } = vi.hoisted(() => {
  const rpc = vi.fn();
  return { rpc, client: { rpc } };
});

vi.mock("@/lib/supabase/client", () => ({ createClient: () => client }));
vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: (namespace?: string) => (key: string, values?: Record<string, unknown>) =>
    values ? `${namespace}.${key}:${JSON.stringify(values)}` : `${namespace}.${key}`,
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={typeof href === "string" ? href : "#"}>{children}</a>
  ),
}));

import ActivityPage from "@/app/[locale]/dashboard/activity/page";
import { useActivityFeed } from "@/hooks/use-activity-feed";
import { parseFeedPage, type ActivityFeedRow } from "@/lib/activity/feed";

const ROW: ActivityFeedRow = {
  id: "a1",
  action: "expense_added",
  created_at: "2026-12-25T09:00:00Z",
  group_id: "g1",
  group_name: "Flat 3",
  metadata: { expense_name: "Dinner", amount: 1234, currency: "USD" },
  settlement_id: null,
};

const ENVELOPE = { as_of: "2026-12-25T12:00:00+00:00", rows: [ROW] };

beforeEach(() => {
  rpc.mockReset();
});

afterEach(cleanup);

describe("#662 the envelope is checked, not cast", () => {
  it("reads the jsonb envelope", () => {
    const page = parseFeedPage(ENVELOPE);
    expect(page.as_of).toBe("2026-12-25T12:00:00+00:00");
    expect(page.rows).toHaveLength(1);
  });

  it("throws on the array a RETURNS TABLE would hand back, rather than reading it as an empty feed", () => {
    // The exact shape a set-returning function produces: an array of rows, no envelope.
    expect(() => parseFeedPage([ROW])).toThrow(/array/);
  });

  it("throws when the envelope has no rows array", () => {
    expect(() => parseFeedPage({ as_of: "2026-12-25T12:00:00+00:00" })).toThrow(/rows/);
    expect(() => parseFeedPage(null)).toThrow(/no envelope/);
  });
});

describe("#662 the hook surfaces a broken payload instead of an empty feed", () => {
  it("takes the envelope's rows", async () => {
    rpc.mockResolvedValue({ data: ENVELOPE, error: null });
    const { result } = renderHook(() => useActivityFeed());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.failed).toBe(false);
    expect(result.current.rows).toHaveLength(1);
    expect(result.current.exhausted).toBe(true);
  });

  it("names the envelope as the cause when the payload is an array", async () => {
    // `failed` alone does not distinguish the two paths: without the parse, `page.rows` is undefined
    // and the very next line reads `.length` on it, so a TypeError lands in the same catch. What
    // separates them is the error itself, which is why this asserts the message and not just the flag.
    const logged: unknown[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      logged.push(args[1]);
    });
    rpc.mockResolvedValue({ data: [ROW], error: null });
    const { result } = renderHook(() => useActivityFeed());
    await waitFor(() => expect(result.current.loading).toBe(false));
    spy.mockRestore();

    expect(result.current.failed).toBe(true);
    expect(result.current.rows).toEqual([]);
    expect(String((logged[0] as Error)?.message ?? "")).toMatch(/jsonb envelope/);
  });
});

describe("#662 the page says so rather than showing 'no activity yet'", () => {
  it("renders the failed state, not the empty state, when the payload is an array", async () => {
    rpc.mockResolvedValue({ data: [ROW], error: null });
    const { container } = render(<ActivityPage />);
    await waitFor(() => expect(container.textContent).toContain("activity.failed"));
    expect(container.textContent).not.toContain("activity.emptyTitle");
    expect(container.textContent).not.toContain("activity.emptyBody");
  });

  it("still renders the empty state for an envelope with no rows", async () => {
    rpc.mockResolvedValue({ data: { as_of: "2026-12-25T12:00:00+00:00", rows: [] }, error: null });
    const { container } = render(<ActivityPage />);
    await waitFor(() => expect(container.textContent).toContain("activity.emptyTitle"));
    expect(container.textContent).not.toContain("activity.failed");
  });
});
