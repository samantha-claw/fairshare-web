// @vitest-environment jsdom
// #486 and #487: a confirmation that cannot identify the row it is about to act on. Two pending
// settlements between the same pair is ordinary in a trip group, and rejecting or cancelling the
// wrong one either marks the wrong row rejected or deletes it outright; two expenses can share the
// title "Dinner".
//
// The assertion is the one the issue asks for: two rows that used to produce the same sentence now
// produce different ones, each naming what it is about. The sentences come from the real catalogue,
// so a missing key or a lost placeholder fails here rather than shipping as `{amount}` on screen.
//
// jsdom has no bidi engine, so the Arabic case asserts the isolation that decides the glyph order -
// U+2066 / U+2069 around the amount and each handle - rather than the rendered order. The order
// itself is measured in a browser and shown in the PR.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const LRI = "\u2066";
const PDI = "\u2069";

const catalogues = {
  en: JSON.parse(readFileSync(resolve(process.cwd(), "messages/en.json"), "utf8")),
  ar: JSON.parse(readFileSync(resolve(process.cwd(), "messages/ar.json"), "utf8")),
} as Record<string, Record<string, Record<string, string>>>;

const h = vi.hoisted(() => ({
  confirm: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
  rpc: vi.fn(),
  locale: { current: "en" },
}));

vi.mock("next-intl", () => ({
  useLocale: () => h.locale.current,
  useTranslations: (namespace?: string) => (key: string, values?: Record<string, string>) => {
    const table = namespace ? catalogues[h.locale.current]?.[namespace] : undefined;
    const raw = table?.[key];
    // A missing key is a bug in the catalogue, not a rendering detail.
    if (typeof raw !== "string") throw new Error(`missing message ${namespace}.${key}`);
    return values ? raw.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole) : raw;
  },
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
  useToast: () => ({ error: h.error, success: h.success, info: h.info, confirm: h.confirm }),
}));
vi.mock("@/lib/supabase/client", () => {
  const chain = () => {
    const c: Record<string, unknown> = {};
    for (const m of ["select", "eq", "neq", "in", "is", "or", "order", "limit", "range", "update", "insert", "delete", "maybeSingle", "single"]) c[m] = () => c;
    (c as { then?: unknown }).then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null, count: 0 });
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
import { useGroupExpenses } from "@/hooks/group/use-group-expenses";

const people: Record<string, { display_name: string; username: string; avatar_url: string }> = {
  u1: { display_name: "Omar", username: "omar", avatar_url: "" },
  u2: { display_name: "Sara", username: "sara", avatar_url: "" },
};

const settlement = (over: Partial<{ id: string; from: string; to: string; amount: number }> = {}) => {
  const from = over.from ?? "u1";
  const to = over.to ?? "u2";
  return {
    id: over.id ?? "s1",
    group_id: "g1",
    from_user: from,
    to_user: to,
    amount: over.amount ?? 25,
    status: "pending" as const,
    notes: null,
    created_at: "2026-12-22T10:00:00Z",
    created_by: from,
    // The profiles follow the ids, which is what makes the direction case a real one.
    from_profile: people[from],
    to_profile: people[to],
  };
};

const titleOf = () => h.confirm.mock.calls.at(-1)?.[0] as string;

beforeEach(() => {
  h.confirm.mockReset();
  h.confirm.mockResolvedValue(false); // nothing after the confirm runs
  h.rpc.mockReset();
  h.locale.current = "en";
});
afterEach(cleanup);

describe("#486 the settlement confirm names the row it is about to act on", () => {
  it("tells two settlements between the same pair apart by their amount", async () => {
    const { result } = renderHook(() => useGroupSettlements("g1", "u1", () => {}, "USD"));

    await result.current.handleRejectSettlement(settlement({ id: "s1", amount: 25 }));
    const first = titleOf();
    await result.current.handleRejectSettlement(settlement({ id: "s2", amount: 40 }));
    const second = titleOf();

    expect(first).toContain("@omar");
    expect(first).toContain("@sara");
    expect(first).toContain("$25.00");
    expect(second).toContain("$40.00");
    // The defect: these used to be the same sentence, "Reject this settlement?".
    expect(first).not.toBe(second);
  });

  it("tells two settlements apart by their direction", async () => {
    const { result } = renderHook(() => useGroupSettlements("g1", "u1", () => {}, "USD"));

    await result.current.handleDeleteSettlement(settlement({ id: "s1", from: "u1", to: "u2" }));
    const outbound = titleOf();
    await result.current.handleDeleteSettlement(settlement({ id: "s2", from: "u2", to: "u1" }));
    const inbound = titleOf();

    expect(outbound).not.toBe(inbound);
    expect(outbound).toContain("Cancel the");
    expect(inbound).toContain("Cancel the");
  });

  it("isolates the amount and both handles in Arabic, so the @ and the symbol stay put", async () => {
    h.locale.current = "ar";
    const { result } = renderHook(() => useGroupSettlements("g1", "u1", () => {}, "USD"));

    await result.current.handleRejectSettlement(settlement());

    const title = titleOf();
    // Each part is one isolated run: opened before it, closed after it. The formatter puts an RLM
    // (U+200F) inside the amount's run, so the assertion is on the run rather than on its prefix.
    expect(title).toContain(`${LRI}@omar${PDI}`);
    expect(title).toContain(`${LRI}@sara${PDI}`);
    expect(new RegExp(`${LRI}[^${PDI}]*US\\$[^${PDI}]*${PDI}`).test(title)).toBe(true);
    expect((title.match(new RegExp(LRI, "g")) ?? []).length).toBe(3);
    expect((title.match(new RegExp(PDI, "g")) ?? []).length).toBe(3);
  });
});

describe("#487 the expense delete confirm names the amount as well as the title", () => {
  const expense = (id: string, amount: number) => ({
    id,
    name: "Dinner",
    amount,
    created_at: "2026-12-22T10:00:00Z",
    paid_by: "u1",
    profiles: { full_name: "Omar", username: "omar", display_name: "Omar", avatar_url: "" },
  });

  it("tells two expenses with the same title apart by their amount", async () => {
    const { result } = renderHook(() => useGroupExpenses("g1", [], () => {}, "u1", "USD"));

    await result.current.handleDeleteExpense("e1", "Dinner", 25);
    const first = titleOf();
    await result.current.handleDeleteExpense("e2", "Dinner", 40);
    const second = titleOf();

    expect(first).toContain('"Dinner"');
    expect(first).toContain("$25.00");
    expect(second).toContain("$40.00");
    expect(first).not.toBe(second);
    // The consequence the sentence already carried is still there.
    expect(first).toContain("recalculate all balances");
  });

  it("isolates the amount in Arabic, and leaves the title outside the isolate", async () => {
    h.locale.current = "ar";
    const { result } = renderHook(() => useGroupExpenses("g1", [], () => {}, "u1", "USD"));

    await result.current.handleDeleteExpense("e1", "Dinner", 25);

    const title = titleOf();
    expect(new RegExp(`${LRI}[^${PDI}]*US\\$[^${PDI}]*${PDI}`).test(title)).toBe(true);
    expect((title.match(new RegExp(LRI, "g")) ?? []).length).toBe(1);
    // The title is free text inside a quoted run already; it does not get an isolate of its own.
    expect(title).not.toContain(`${LRI}Dinner`);
  });
});
