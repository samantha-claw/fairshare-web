// @vitest-environment jsdom
// #662: the adapter reads DB's `activity_feed`, which returns `jsonb` - `{ as_of, rows }`. These hold
// the one failure that photographs well: a payload shaped like a table comes back as an array,
// `array.rows` is `undefined`, and the page renders its empty state with no error at all. A test that
// passes on both an empty feed and a broken one is decoration, so each case here is paired with the
// state it must NOT be confused with.
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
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
import { ACTIVITY_PAGE_SIZE, useActivityFeed } from "@/hooks/use-activity-feed";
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

/** `n` rows, newest first, one minute apart, so page boundaries are predictable. */
const rows = (n: number, prefix: string, fromMs = Date.parse("2026-12-25T09:00:00Z")): ActivityFeedRow[] =>
  Array.from({ length: n }, (_, i) => ({
    ...ROW,
    id: `${prefix}-${i}`,
    created_at: new Date(fromMs - i * 60_000).toISOString(),
  }));

describe("#662 page two carries page one's snapshot", () => {
  it("sends the second call the same as_of and the cursor from page one's last row", async () => {
    const page1 = { as_of: "2026-12-25T12:00:00+00:00", rows: rows(ACTIVITY_PAGE_SIZE, "p1") };
    const page2 = { as_of: "2026-12-25T12:00:00+00:00", rows: rows(4, "p2", Date.parse("2026-12-24T09:00:00Z")) };
    rpc.mockResolvedValueOnce({ data: page1, error: null }).mockResolvedValueOnce({ data: page2, error: null });

    const { result } = renderHook(() => useActivityFeed());
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => {
      await result.current.loadMore();
    });
    await waitFor(() => expect(result.current.rows).toHaveLength(ACTIVITY_PAGE_SIZE + 4));

    const firstArgs = rpc.mock.calls[0][1] as Record<string, unknown>;
    const secondArgs = rpc.mock.calls[1][1] as Record<string, unknown>;
    const lastOfPageOne = page1.rows[page1.rows.length - 1];

    expect(firstArgs).toEqual({
      _group_id: null,
      _before: null,
      _before_id: null,
      _limit: ACTIVITY_PAGE_SIZE,
      _as_of: null,
    });
    // The whole point: as_of is the one page one received, passed through untouched. If loadMore ever
    // builds it itself the snapshot widens, and a settlement that takes a step mid-session can come
    // back at the top of page two. These assert the values, not that a call happened.
    expect(secondArgs).toEqual({
      _group_id: null,
      _before: lastOfPageOne.created_at,
      _before_id: lastOfPageOne.id,
      _limit: ACTIVITY_PAGE_SIZE,
      _as_of: page1.as_of,
    });
  });

  it("holds page one's as_of when a collapsed settlement straddles the boundary", async () => {
    // Page one ends on a collapsed settlement; between the two calls that settlement takes a new
    // step, so it would sort above the cursor. What the hook owes here is the unchanged as_of and the
    // anchor cursor of the row it actually showed - bounding the page is the RPC's job, and
    // supabase/tests/activity_feed.sql is where "does not reappear" is asserted.
    const settlement: ActivityFeedRow = {
      ...ROW,
      id: "p1-settlement",
      action: "settlement_approved",
      settlement_id: "s1",
      created_at: "2026-12-25T10:00:00Z",
    };
    const page1 = { as_of: "2026-12-25T12:00:00+00:00", rows: [...rows(ACTIVITY_PAGE_SIZE - 1, "p1"), settlement] };
    const page2 = { as_of: "2026-12-25T12:00:00+00:00", rows: rows(3, "p2", Date.parse("2026-12-24T09:00:00Z")) };
    rpc.mockResolvedValueOnce({ data: page1, error: null }).mockResolvedValueOnce({ data: page2, error: null });

    const { result } = renderHook(() => useActivityFeed());
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => {
      await result.current.loadMore();
    });

    const secondArgs = rpc.mock.calls[1][1] as Record<string, unknown>;
    expect(secondArgs._as_of).toBe("2026-12-25T12:00:00+00:00");
    expect(secondArgs._before).toBe(settlement.created_at);
    expect(secondArgs._before_id).toBe("p1-settlement");
  });
});

describe("#662 the cursor advances from the page it just received", () => {
  it("takes page three's cursor from page two's last row, and shows every row once", async () => {
    // Nothing above makes a third call, so advancing from page two's *first* row instead of its last
    // stays green with two pages. In production that returns the rows between those two rows a second
    // time - duplicates with no error. This is the assertion that closes that hole (#669).
    const asOf = "2026-12-25T12:00:00+00:00";
    const page1 = { as_of: asOf, rows: rows(ACTIVITY_PAGE_SIZE, "p1") };
    const page2 = {
      as_of: asOf,
      rows: rows(ACTIVITY_PAGE_SIZE, "p2", Date.parse("2026-12-24T09:00:00Z")),
    };
    const page3 = { as_of: asOf, rows: rows(3, "p3", Date.parse("2026-12-23T09:00:00Z")) };
    rpc
      .mockResolvedValueOnce({ data: page1, error: null })
      .mockResolvedValueOnce({ data: page2, error: null })
      .mockResolvedValueOnce({ data: page3, error: null });

    const { result } = renderHook(() => useActivityFeed());
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => {
      await result.current.loadMore();
    });
    await waitFor(() => expect(result.current.rows).toHaveLength(ACTIVITY_PAGE_SIZE * 2));
    await act(async () => {
      await result.current.loadMore();
    });
    await waitFor(() => expect(result.current.rows).toHaveLength(ACTIVITY_PAGE_SIZE * 2 + 3));

    const thirdArgs = rpc.mock.calls[2][1] as Record<string, unknown>;
    const lastOfPageTwo = page2.rows[page2.rows.length - 1];
    const firstOfPageTwo = page2.rows[0];

    expect(thirdArgs._before).toBe(lastOfPageTwo.created_at);
    expect(thirdArgs._before_id).toBe(lastOfPageTwo.id);
    // Stated as an inequality too: the first row of page two is the value the regression would send,
    // and it must not be what page three is asked for.
    expect(thirdArgs._before_id).not.toBe(firstOfPageTwo.id);
    expect(thirdArgs._as_of).toBe(asOf);

    const ids = result.current.rows.map((r) => r.id);
    expect(ids).toHaveLength(ACTIVITY_PAGE_SIZE * 2 + 3);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("#662 the retry button re-asks", () => {
  it("recovers the feed when the first attempt failed", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockResolvedValueOnce({ data: null, error: new Error("boom") }).mockResolvedValueOnce({
      data: ENVELOPE,
      error: null,
    });

    const { container } = render(<ActivityPage />);
    await waitFor(() => expect(container.textContent).toContain("activity.retry"));

    fireEvent.click(screen.getByText("activity.retry"));

    await waitFor(() => expect(container.textContent).toContain("Dinner"));
    expect(container.textContent).not.toContain("activity.failed");
    errors.mockRestore();
  });
});
