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
  amountRows: [] as { amount: number | string }[],
  fromTable: [] as string[],
  amountQuery: { groupId: null as string | null },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));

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
      chain.eq = (column: string, value: string) => {
        if (column === "group_id") h.amountQuery.groupId = value;
        return chain;
      };
      (chain as { then?: unknown }).then = (resolve: (value: unknown) => unknown) =>
        resolve({ data: h.amountRows, error: null });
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
    expect(result.current.totalGroupExpenses).toBe(560);
    expect(result.current.expenses).toHaveLength(50);
  });

  it("asks the expenses table for this group's amounts", async () => {
    const { result } = renderHook(() => useGroupData(GROUP));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(h.fromTable).toContain("expenses");
    expect(h.amountQuery.groupId).toBe(GROUP);
  });

  it("does not depend on the order the window came back in", async () => {
    // Two loads, the same 60 rows, the window shuffled. A sum over the window would differ; the sum
    // over every amount cannot.
    const first = renderHook(() => useGroupData(GROUP));
    await waitFor(() => expect(first.result.current.loading).toBe(false));
    const firstTotal = first.result.current.totalGroupExpenses;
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

    expect(second.result.current.totalGroupExpenses).toBe(firstTotal);
  });
});
