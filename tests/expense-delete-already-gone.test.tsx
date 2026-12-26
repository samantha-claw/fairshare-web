// @vitest-environment jsdom
// #84: `delete_expense` raises P0002 when the expense (or the group it belongs to) is already gone, and
// that is the correct database behaviour - #83 added it. The handler treated every error the same, so
// two people deleting the same expense, or one deleting a row another device already removed, showed
// "delete failed" and skipped `refetch()`, leaving a stale row on screen for an action that was
// effectively done.
//
// These render the real hook with an injected `refetch` and a stubbed RPC, so the assertions are on what
// the handler actually does: which code refreshes the list, and which one still tells the user no. The
// second case matters as much as the first - P0002 means gone, but 42501 means refused, and a fix that
// silenced both would hide a real refusal behind a refreshed list.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
  confirm: vi.fn(),
}));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));
vi.mock("next/navigation", () => {
  const router = { push: () => {}, replace: () => {}, refresh: () => {}, back: () => {} };
  return { useRouter: () => router, usePathname: () => "/dashboard/groups/g1" };
});
vi.mock("@/i18n/navigation", () => {
  const router = { push: () => {}, replace: () => {}, refresh: () => {}, back: () => {} };
  return { useRouter: () => router, usePathname: () => "/dashboard/groups/g1", Link: "a" };
});

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({
    error: h.error,
    success: h.success,
    info: h.info,
    confirm: h.confirm,
  }),
}));

vi.mock("@/lib/supabase/client", () => {
  const chain = () => {
    const c: Record<string, unknown> = {};
    for (const m of [
      "select", "eq", "neq", "in", "is", "or", "order", "limit", "range",
      "update", "insert", "delete", "maybeSingle", "single",
    ]) {
      c[m] = () => c;
    }
    (c as { then?: unknown }).then = (resolve: (v: unknown) => unknown) =>
      resolve({ data: [], error: null, count: 0 });
    return c;
  };
  return {
    createClient: () => ({
      auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) },
      from: () => chain(),
      rpc: h.rpc,
    }),
  };
});

import { useGroupExpenses } from "@/hooks/group/use-group-expenses";

/** The hook with a refetch the test can watch, and the group's currency it now takes. */
function renderExpenses(refetch: () => void) {
  return renderHook(() => useGroupExpenses("g1", [], refetch, "u1", "USD"));
}

describe("#84 deleting an expense that is already gone", () => {
  beforeEach(() => {
    h.rpc.mockReset();
    h.error.mockReset();
    h.confirm.mockReset();
    h.confirm.mockResolvedValue(true);
  });

  afterEach(cleanup);

  it("treats P0002 as the outcome the caller asked for: refetch, and no failure toast", async () => {
    h.rpc.mockResolvedValue({
      data: null,
      error: { code: "P0002", message: "المصروف غير موجود." },
    });
    const refetch = vi.fn();
    const { result } = renderExpenses(refetch);

    await result.current.handleDeleteExpense("e1", "Dinner", 25);

    expect(refetch).toHaveBeenCalledTimes(1);
    expect(h.error).not.toHaveBeenCalled();
  });

  it("still reports a refusal, because 42501 is not the same as gone", async () => {
    h.rpc.mockResolvedValue({
      data: null,
      error: { code: "42501", message: "ليس لديك صلاحية لحذف هذا المصروف." },
    });
    const refetch = vi.fn();
    const { result } = renderExpenses(refetch);

    await result.current.handleDeleteExpense("e1", "Dinner", 25);

    expect(h.error).toHaveBeenCalledWith("expenses.deleteFailed");
    expect(refetch).not.toHaveBeenCalled();
  });

  it("still refetches when the delete succeeds", async () => {
    h.rpc.mockResolvedValue({ data: null, error: null });
    const refetch = vi.fn();
    const { result } = renderExpenses(refetch);

    await result.current.handleDeleteExpense("e1", "Dinner", 25);

    expect(refetch).toHaveBeenCalledTimes(1);
    expect(h.error).not.toHaveBeenCalled();
  });

  it("does nothing when the confirmation is declined", async () => {
    h.confirm.mockResolvedValue(false);
    const refetch = vi.fn();
    const { result } = renderExpenses(refetch);

    await result.current.handleDeleteExpense("e1", "Dinner", 25);

    expect(h.rpc).not.toHaveBeenCalled();
    expect(refetch).not.toHaveBeenCalled();
  });
});
