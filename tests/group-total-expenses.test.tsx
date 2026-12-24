// @vitest-environment jsdom
// #65 — the group page showed the total of the 50 newest expenses, not the group's total, and the
// figure changed between reloads because `ORDER BY created_at DESC LIMIT 50` has no tie-breaker. The
// fixture makes the two answers different on purpose: 60 expenses, 50 of them in the RPC window.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";

const GROUP = "33333333-4444-5555-6666-777777777777";
const ME = "11111111-2222-3333-4444-555555555555";

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  amountRows: [] as { amount: number | string; currency?: string }[],
  fromTable: [] as string[],
  amountQuery: {
    groupId: null as string | null,
    order: null as string | null,
    ranges: [] as [number, number][],
  },
}));

vi.mock("next/navigation", () => {
  // One stable router: a new object per render rebuilds the hook's fetch callback every pass, and the
  // effect then refetches forever. The app's useRouter is stable, so the stub has to be too.
  const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn() };
  return { useRouter: () => router, usePathname: () => "/dashboard/groups/g" };
});

// #47: the hooks now redirect through next-intl's router, which prefixes the active locale.
vi.mock("@/i18n/navigation", () => {
  const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() };
  return { useRouter: () => router, usePathname: () => "/dashboard/groups/g", Link: "a" };
});

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));

vi.mock("@/lib/supabase/client", () => {
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: ME } }, error: null }) },
    rpc: h.rpc,
    from: (table: string) => {
      h.fromTable.push(table);
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      // PostgREST caps a response at `max-rows` (1000 by default). The stub models that cap, so a
      // read that forgets to page returns 1000 rows and the total is visibly short.
      let from = 0;
      let to = Math.min(h.amountRows.length - 1, 999);
      chain.eq = (column: string, value: string) => {
        if (column === "group_id") h.amountQuery.groupId = value;
        return chain;
      };
      chain.order = (column: string) => {
        h.amountQuery.order = column;
        return chain;
      };
      // PostgREST applies the range server-side, so the stub has to as well: a paging test against a
      // stub that ignored .range() would pass whatever the code did.
      chain.range = (start: number, end: number) => {
        h.amountQuery.ranges.push([start, end]);
        from = start;
        to = end;
        return chain;
      };
      // The slice is taken at await time from the last range the chain was given, so the stub cannot
      // disagree with itself about which window the query asked for.
      (chain as { then?: unknown }).then = (resolve: (value: unknown) => unknown) => {
        const last = h.amountQuery.ranges[h.amountQuery.ranges.length - 1];
        const start = last ? last[0] : from;
        const end = last ? last[1] : to;
        resolve({ data: h.amountRows.slice(start, end + 1), error: null });
      };
      return chain;
    },
  };
  return { createClient: () => client };
});

import { useGroupData } from "@/hooks/group/use-group-data";

/** 60 expenses: the 50 in the RPC window are the newest ones and sum to 500, all 60 sum to 560. */
function fixtures() {
  const newest = Array.from({ length: 50 }, (_, i) => ({
    id: `e-new-${i}`,
    name: `Expense ${i}`,
    amount: 10,
    created_at: "2026-12-14T10:00:00Z",
    paid_by: ME,
    split_type: "equal",
    category: "other",
    profiles: { display_name: "Kli", full_name: "Kli", username: "kli", avatar_url: "" },
    expense_splits: [],
  }));
  const older = Array.from({ length: 10 }, (_, i) => ({
    id: `e-old-${i}`,
    name: `Older ${i}`,
    amount: 6,
    created_at: "2026-11-01T10:00:00Z",
    paid_by: ME,
    split_type: "equal",
    category: "other",
    profiles: { display_name: "Kli", full_name: "Kli", username: "kli", avatar_url: "" },
    expense_splits: [],
  }));

  return {
    window: [...newest, ...older].slice(0, 50),
    allAmounts: [...newest.map((e) => ({ amount: e.amount })), ...older.map((e) => ({ amount: e.amount }))],
  };
}

beforeEach(() => {
  const f = fixtures();
  h.amountRows = f.allAmounts;
  h.fromTable.length = 0;
  h.amountQuery.groupId = null;
  h.amountQuery.order = null;
  h.amountQuery.ranges = [];
  h.rpc.mockReset().mockResolvedValue({
    data: {
      group: { id: GROUP, name: "Trip", currency: "USD", owner_id: ME },
      members: [],
      former_members: [],
      expenses: f.window,
      balances: [],
      balances_by_currency: [],
      pending_settlements: [],
      completed_settlements: [],
    },
    error: null,
  });
});

afterEach(cleanup);

describe("#65 the group total is the group's total", () => {
  it("sums every expense, not the 50-row window the group RPC returns", async () => {
    const { result } = renderHook(() => useGroupData(GROUP));
    await waitFor(() => expect(result.current.loading).toBe(false));

    // 60 rows of 10 and 6 sum to 560. Summing the window would say 500, which is what the page showed.
    expect(result.current.totalGroupExpensesMinor).toBe(56000);
    expect(result.current.expenses).toHaveLength(50);
  });

  it("asks the expenses table for this group's amounts", async () => {
    const { result } = renderHook(() => useGroupData(GROUP));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(h.fromTable).toContain("expenses");
    expect(h.amountQuery.groupId).toBe(GROUP);
  });

  it("pages past the response cap instead of summing the first 1000 rows", async () => {
    // The review's point: PostgREST caps a response at max-rows, so one select sums the first 1000
    // rows and calls it the total. 1000 rows of 1 plus 40 rows of 5 must read as 1200, and the stub
    // applies the range, so a single unpaged read cannot pass this.
    h.amountRows = [
      ...Array.from({ length: 1000 }, () => ({ amount: 1 })),
      ...Array.from({ length: 40 }, () => ({ amount: 5 })),
    ];

    const { result } = renderHook(() => useGroupData(GROUP));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.totalGroupExpensesMinor).toBe(120000);
    expect(h.amountQuery.ranges).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });

  it("pages over a stable order, so no row is counted twice or skipped", async () => {
    h.amountRows = Array.from({ length: 1001 }, () => ({ amount: 1 }));

    const { result } = renderHook(() => useGroupData(GROUP));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(h.amountQuery.order).toBe("id");
    expect(result.current.totalGroupExpensesMinor).toBe(100100);
  });

/** Point the group RPC at a group in the given currency. */
function withCurrency(code: string) {
  const f = fixtures();
  h.rpc.mockResolvedValue({
    data: {
      group: { id: GROUP, name: "Trip", currency: code, owner_id: ME },
      members: [],
      former_members: [],
      expenses: f.window,
      balances: [],
      balances_by_currency: [],
      pending_settlements: [],
      completed_settlements: [],
    },
    error: null,
  });
}

  it("does not depend on the order the window came back in", async () => {
    // Two loads, the same 60 rows, the window shuffled. A sum over the window would differ; the sum
    // over every amount cannot.
    const first = renderHook(() => useGroupData(GROUP));
    await waitFor(() => expect(first.result.current.loading).toBe(false));
    const firstTotal = first.result.current.totalGroupExpensesMinor;
    cleanup();

    const f = fixtures();
    h.rpc.mockResolvedValue({
      data: {
        group: { id: GROUP, name: "Trip", currency: "USD", owner_id: ME },
        members: [],
        former_members: [],
        expenses: [...f.window].reverse(),
        balances: [],
        balances_by_currency: [],
        pending_settlements: [],
        completed_settlements: [],
      },
      error: null,
    });

    const second = renderHook(() => useGroupData(GROUP));
    await waitFor(() => expect(second.result.current.loading).toBe(false));

    expect(second.result.current.totalGroupExpensesMinor).toBe(firstTotal);
  });
  it("sums in the currency's own minor unit, not a hardcoded two decimals", async () => {
    // The old expression was a float sum formatted with two decimals. 1234 yen is 1234 minor units,
    // not 123400, and 1.234 dinar is 1234 fils, not 123. Both cases make that expression wrong rather
    // than merely imprecise, which is what the fixture above could not show.
    withCurrency("JPY");
    h.amountRows = [{ amount: 1234 }, { amount: 1 }];
    const jpy = renderHook(() => useGroupData(GROUP));
    await waitFor(() => expect(jpy.result.current.loading).toBe(false));
    expect(jpy.result.current.totalGroupExpensesMinor).toBe(1235);
    cleanup();

    withCurrency("KWD");
    h.amountRows = [{ amount: 1.234 }, { amount: 0.001 }];
    const kwd = renderHook(() => useGroupData(GROUP));
    await waitFor(() => expect(kwd.result.current.loading).toBe(false));
    expect(kwd.result.current.totalGroupExpensesMinor).toBe(1235);
    expect(kwd.result.current.totalGroupExpensesSkipped).toBe(0);
  });

  it("counts the expense it could not read instead of shrinking the total in silence", async () => {
    // More decimal places than the currency holds is a data problem: the row is left out and counted,
    // so the overview can say the figure is not the whole group's.
    h.amountRows = [{ amount: "1.2345" }, { amount: 2 }];
    const { result } = renderHook(() => useGroupData(GROUP));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.totalGroupExpensesMinor).toBe(200);
    expect(result.current.totalGroupExpensesSkipped).toBe(1);
  });
});

// #615: every row carries its own currency (`expenses.currency`, DEFAULT 'USD' NOT NULL) and the total
// read each one with the group's currency instead. Two shapes of the same defect: a row whose exponent
// differs from the group's, and rows in different currencies that happen to share one.
describe("#615 the group total is per currency, not every row read in the group's", () => {
  it("does not read a JPY row with the group's two decimals", async () => {
    h.amountRows = [
      { amount: 10, currency: "USD" },
      { amount: 100, currency: "JPY" },
    ];

    const { result } = renderHook(() => useGroupData(GROUP));
    await waitFor(() => expect(result.current.loading).toBe(false));

    // 10.00 USD is 1000 minor units. 100 yen is 100 minor units of its own currency: read with the
    // group's two decimals it became 10000, which is 100.00 USD - a hundredfold error.
    expect(result.current.totalGroupExpensesMinor).toBe(1000);
    expect(result.current.totalGroupExpensesByCurrency).toEqual([{ currency: "JPY", minor: 100 }]);
  });

  it("does not add a EUR row to a USD total because both have two decimals", async () => {
    h.amountRows = [
      { amount: 5, currency: "USD" },
      { amount: 10, currency: "EUR" },
    ];

    const { result } = renderHook(() => useGroupData(GROUP));
    await waitFor(() => expect(result.current.loading).toBe(false));

    // Both are two-decimal currencies, so nothing in the arithmetic looks wrong - the row is simply
    // counted as if it were dollars.
    expect(result.current.totalGroupExpensesMinor).toBe(500);
    expect(result.current.totalGroupExpensesByCurrency).toEqual([{ currency: "EUR", minor: 1000 }]);
  });
});
