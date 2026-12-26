// @vitest-environment jsdom
// #151/#312: the four group hooks built their callbacks without listing `t` or `toast`, so the lint
// surface that never covered hooks/ could not see it. Adding a dependency is only safe if that
// dependency is stable: a `t` or `toast` that changed identity every render would rebuild every
// callback, and a consumer effect that depends on one would then re-run on every render. These tests
// hold the property the fix relies on, rather than the absence of a warning.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useTranslations: () => {
    const t = (key: string) => key;
    return t;
  },
  useLocale: () => "en",
}));

vi.mock("next/navigation", () => {
  const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() };
  return { useRouter: () => router, usePathname: () => "/dashboard/groups/g1" };
});

vi.mock("@/i18n/navigation", () => {
  const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() };
  return { useRouter: () => router, usePathname: () => "/dashboard/groups/g1", Link: "a" };
});

// A toast whose actions are memoised once, the way the real provider memoises them: the point of the
// test is what the hooks do with a stable `toast`, so the mock must be stable too.
const toastActions = {
  error: vi.fn(),
  success: vi.fn(),
  confirm: vi.fn(async () => true),
  info: vi.fn(),
};
vi.mock("@/hooks/use-toast", () => ({ useToast: () => toastActions }));

vi.mock("@/lib/supabase/client", () => {
  const chain = () => {
    const c: Record<string, unknown> = {};
    for (const m of ["select", "eq", "neq", "in", "is", "or", "order", "limit", "range", "update", "insert", "delete", "maybeSingle", "single"]) {
      c[m] = () => c;
    }
    (c as { then?: unknown }).then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null, count: 0 });
    return c;
  };
  return {
    createClient: () => ({
      auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) },
      from: () => chain(),
      rpc: async (fn: string) => {
        rpcCalls.push(fn);
        return { data: [], error: null };
      },
    }),
  };
});

const rpcCalls: string[] = [];

import { useGroupSettlements } from "@/hooks/group/use-group-settlements";
import { useGroupSettings } from "@/hooks/group/use-group-settings";
import { useGroupExpenses } from "@/hooks/group/use-group-expenses";

/** #486: the confirm names the row, so the hook takes the settlement rather than its id. */
const settlementRow = (id: string) => ({
  id,
  group_id: "g1",
  from_user: "u1",
  to_user: "u2",
  amount: 25,
  status: "pending" as const,
  notes: null,
  created_at: "2026-12-22T10:00:00Z",
  created_by: "u1",
  from_profile: { display_name: "Omar", username: "omar", avatar_url: "" },
  to_profile: { display_name: "Sara", username: "sara", avatar_url: "" },
});

afterEach(cleanup);

describe("#151 the group hooks still do their job with t and toast in the dependency lists", () => {
  it("useGroupSettlements cancels through the RPC after confirming", async () => {
    const { result } = renderHook(() => useGroupSettlements("g1", "u1", () => {}, "USD"));
    await result.current.handleDeleteSettlement(settlementRow("s1"));

    expect(toastActions.confirm).toHaveBeenCalled();
    // #28: the cancel goes through the RPC so the audit row cannot be skipped.
    expect(rpcCalls).toContain("cancel_settlement");
  });

  it("useGroupExpenses refuses a comma-junk amount with the translated code", async () => {
    const { result } = renderHook(() => useGroupExpenses("g1", [], () => {}, "u1", "USD"));
    result.current.setExpenseName("Dinner");
    result.current.setExpenseAmount("12abc");
    await result.current.handleSaveExpense({ preventDefault: () => {} } as unknown as React.FormEvent, [], "equal");

    // The message is the catalog key, which is what the page translates; a broken `t` would throw here.
    expect(toastActions.error).toHaveBeenCalledWith("expenses.invalidAmount");
  });

  it("useGroupSettings refuses a delete whose typed name does not match", async () => {
    const { result } = renderHook(() =>
      useGroupSettings("g1", { id: "g1", name: "Trip" } as never, "u1", [])
    );
    result.current.setDeleteConfirmText("wrong");
    await result.current.handleDeleteGroup();

    expect(toastActions.error).toHaveBeenCalledWith("groupSettings.nameMismatch");
  });
});

// #299: how many decimals an amount may carry is a fact about its currency. Both forms used to read
// any amount with two decimals, so a JPY group could be given `2000.50`, which the schema then stored
// and the screens disagreed about: the expense list rounded it to ¥2,001 and the analysis tab refused
// the row and left it out of the total.
//
// The setters go through `act` on purpose: `result.current` is the last render's snapshot, so setting
// state and calling the handler in the same tick would hand it the previous, empty amount and every
// case below would pass for the wrong reason.
describe("#299 both money forms read the amount in the group's currency", () => {
  const submit = { preventDefault: () => {} } as unknown as React.FormEvent;

  async function saveExpense(currency: string, amount: string) {
    const view = renderHook(() => useGroupExpenses("g1", [], () => {}, "u1", currency));
    act(() => {
      view.result.current.setExpenseName("Dinner");
      view.result.current.setExpenseAmount(amount);
    });
    await view.result.current.handleSaveExpense(submit, [], "equal");
    return view;
  }

  it("refuses a fractional yen in the expense form", async () => {
    toastActions.error.mockClear();
    await saveExpense("JPY", "2000.50");
    expect(toastActions.error).toHaveBeenCalledWith("expenses.invalidAmount");
  });

  it("accepts a whole yen amount, so the rule is about decimals and not about yen", async () => {
    toastActions.error.mockClear();
    await saveExpense("JPY", "2000");
    // The form moves on to the schema, which rejects this fixture for its missing payer - the point is
    // that the amount itself was not what stopped it.
    expect(toastActions.error).not.toHaveBeenCalledWith("expenses.invalidAmount");
  });

  it("still accepts two decimals in a currency that has them", async () => {
    toastActions.error.mockClear();
    await saveExpense("USD", "12.34");
    expect(toastActions.error).not.toHaveBeenCalledWith("expenses.invalidAmount");
  });

  it("refuses a fractional yen in the settle-up form too", async () => {
    toastActions.error.mockClear();
    const view = renderHook(() => useGroupSettlements("g1", "u1", vi.fn(), "JPY"));
    act(() => {
      view.result.current.setSettleAmount("100.5");
      view.result.current.setSettleReceiver("22222222-2222-4222-8222-222222222222");
    });
    await view.result.current.handleInitiateSettlement(submit);
    expect(toastActions.error).toHaveBeenCalledWith("settlements.invalidAmount");
  });
});
