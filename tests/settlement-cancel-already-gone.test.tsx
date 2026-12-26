// @vitest-environment jsdom
// #421: `cancel_settlement` used to raise 23514 for three different situations in one sentence - the
// settlement is not there, it is already cancelled or approved, or it belongs to someone else - so the
// client could not tell them apart and showed "cancel failed" for the second cancel of the same pending
// request, leaving the row on screen. #425 split the codes: P0253 means there is nothing left to cancel,
// 23514 still means it exists and is not yours.
//
// These render the real hook with an injected `refetch` and a stubbed RPC. The refusal case is the one
// that matters as much as the success case: a fix that treated every error as success would pass a test
// that only checked P0253, and would silently swallow a real refusal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
  confirm: vi.fn(),
}));

// Namespace-aware, so the assertions also catch a sentence read from the wrong catalog: this hook once
// read the settle-modal sentences through the `toasts` namespace and showed the user a key that does
// not exist there.
vi.mock("next-intl", () => ({
  useTranslations: (namespace?: string) => (key: string) =>
    namespace ? `${namespace}.${key}` : key,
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

import { useGroupSettlements } from "@/hooks/group/use-group-settlements";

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

/** The hook with a refetch the test can watch. */
function renderSettlements(refetch: () => void) {
  return renderHook(() => useGroupSettlements("g1", "u1", refetch, "USD"));
}

describe("#421 cancelling a settlement that is already gone", () => {
  beforeEach(() => {
    h.rpc.mockReset();
    h.error.mockReset();
    h.confirm.mockReset();
    h.confirm.mockResolvedValue(true);
  });

  afterEach(cleanup);

  it("treats P0253 as the outcome the caller asked for: refetch, and no failure toast", async () => {
    h.rpc.mockResolvedValue({
      data: null,
      error: { code: "P0253", message: "That settlement is already cancelled" },
    });
    const refetch = vi.fn();
    const { result } = renderSettlements(refetch);

    await result.current.handleDeleteSettlement(settlementRow("s1"));

    expect(refetch).toHaveBeenCalledTimes(1);
    expect(h.error).not.toHaveBeenCalled();
  });

  it("still reports a refusal, because 23514 means not yours, not gone", async () => {
    h.rpc.mockResolvedValue({
      data: null,
      error: { code: "23514", message: "Settlement not yours to cancel" },
    });
    const refetch = vi.fn();
    const { result } = renderSettlements(refetch);

    await result.current.handleDeleteSettlement(settlementRow("s1"));

    expect(h.error).toHaveBeenCalledWith("settleModal.cancelFailed");
    expect(refetch).not.toHaveBeenCalled();
  });

  it("still reports any other code, so a fix cannot silence every error", async () => {
    h.rpc.mockResolvedValue({
      data: null,
      error: { code: "42501", message: "Not authenticated" },
    });
    const refetch = vi.fn();
    const { result } = renderSettlements(refetch);

    await result.current.handleDeleteSettlement(settlementRow("s1"));

    expect(h.error).toHaveBeenCalledWith("settleModal.cancelFailed");
    expect(refetch).not.toHaveBeenCalled();
  });

  it("still refetches when the cancel succeeds", async () => {
    h.rpc.mockResolvedValue({ data: null, error: null });
    const refetch = vi.fn();
    const { result } = renderSettlements(refetch);

    await result.current.handleDeleteSettlement(settlementRow("s1"));

    expect(refetch).toHaveBeenCalledTimes(1);
    expect(h.error).not.toHaveBeenCalled();
  });

  it("does nothing when the confirmation is declined", async () => {
    h.confirm.mockResolvedValue(false);
    const refetch = vi.fn();
    const { result } = renderSettlements(refetch);

    await result.current.handleDeleteSettlement(settlementRow("s1"));

    expect(h.rpc).not.toHaveBeenCalled();
    expect(refetch).not.toHaveBeenCalled();
  });
});
