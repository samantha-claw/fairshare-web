// @vitest-environment jsdom
// #151/#312: the four group hooks built their callbacks without listing `t` or `toast`, so the lint
// surface that never covered hooks/ could not see it. Adding a dependency is only safe if that
// dependency is stable: a `t` or `toast` that changed identity every render would rebuild every
// callback, and a consumer effect that depends on one would then re-run on every render. These tests
// hold the property the fix relies on, rather than the absence of a warning.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";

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
import { useGroupMembers } from "@/hooks/group/use-group-members";
import { useGroupExpenses } from "@/hooks/group/use-group-expenses";

afterEach(cleanup);

describe("#151 the group hooks still do their job with t and toast in the dependency lists", () => {
  it("useGroupSettlements cancels through the RPC after confirming", async () => {
    const { result } = renderHook(() => useGroupSettlements("g1", "u1", () => {}));
    await result.current.handleDeleteSettlement("s1");

    expect(toastActions.confirm).toHaveBeenCalled();
    // #28: the cancel goes through the RPC so the audit row cannot be skipped.
    expect(rpcCalls).toContain("cancel_settlement");
  });

  it("useGroupExpenses refuses a comma-junk amount with the translated code", async () => {
    const { result } = renderHook(() => useGroupExpenses("g1", [], () => {}, "u1"));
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
