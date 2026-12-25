// @vitest-environment jsdom
// #36 at the hook: the profile must take its balances from get_dashboard_data and stop computing them
// from raw expenses, splits and settlements. The fixture is chosen so a recomputation would produce a
// different number than the server's, which is what makes these tests bite.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";

const ME = "11111111-2222-3333-4444-555555555555";

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  replace: vi.fn(),
  locale: "en" as string,
  tablesRead: [] as string[],
  chainCalls: [] as { table: string; method: string; args: unknown[] }[],
}));

vi.mock("@/i18n/navigation", () => {
  // One stable router: a fresh object per render rebuilds the hook's callbacks and the effect loops.
  const router = { replace: h.replace, push: vi.fn(), refresh: vi.fn(), back: vi.fn() };
  return { useRouter: () => router, usePathname: () => "/dashboard/profile", Link: "a" };
});

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  // #402: the share link is built from the active locale, so the locale has to be switchable here
  // rather than fixed at import time.
  useLocale: () => h.locale,
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: ME } }, error: null }) },
    rpc: h.rpc,
    from: h.from,
  }),
}));

import { useProfile } from "@/hooks/use-profile";

// A query-builder stub: every method returns itself, the chain settles on await, and each call is
// recorded so a filter that must be present can be asserted rather than assumed.
function builder(table: string, result: unknown) {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in", "is", "or", "order", "limit", "single", "maybeSingle"]) {
    chain[method] = (...args: unknown[]) => {
      h.chainCalls.push({ table, method, args });
      return chain;
    };
  }
  (chain as { then?: unknown }).then = (resolve: (value: unknown) => unknown) => resolve(result);
  return chain;
}

const DASHBOARD = {
  profile: { display_name: "Kli", avatar_url: "" },
  groups: [
    // The server says +75. A recomputation from the raw rows of this group would say 100 - 25 = 75
    // only because the split was already resolved; the EUR bucket is what the old code mixed in, and
    // the recomputed number would then have been 115.
    {
      group_id: "g-1",
      group_name: "Trip",
      currency: "USD",
      owner_id: ME,
      created_at: "2026-12-01T00:00:00Z",
      net_balance: 75,
      other_currency_balances: [{ currency: "EUR", net_balance: 40 }],
    },
    {
      group_id: "g-2",
      group_name: "Flat",
      currency: "USD",
      owner_id: ME,
      created_at: "2026-11-01T00:00:00Z",
      net_balance: -25,
      other_currency_balances: [],
    },
  ],
  recent_expenses: [],
};

beforeEach(() => {
  h.tablesRead.length = 0;
  h.chainCalls.length = 0;
  h.rpc.mockReset();
  h.from.mockReset();
  h.replace.mockReset();

  h.rpc.mockResolvedValue({ data: DASHBOARD, error: null });
  h.from.mockImplementation((table: string) => {
    h.tablesRead.push(table);
    if (table === "profiles") {
      return builder(table, {
        data: {
          id: ME,
          username: "kli",
          full_name: "Kli Mixico",
          display_name: "Kli",
          avatar_url: null,
          bio: null,
          created_at: "2026-01-01T00:00:00Z",
          is_public: true,
        },
        error: null,
      });
    }
    if (table === "group_members") {
      // The active-group count. head + count lands in `count`.
      return builder(table, { count: 1, error: null });
    }
    return builder(table, { data: [], error: null });
  });
});

afterEach(() => {
  cleanup();
  h.locale = "en";
});

async function profile() {
  const { result } = renderHook(() => useProfile());
  await waitFor(() => expect(result.current.loading).toBe(false));
  return result.current;
}

describe("useProfile reads balances from the server (#36)", () => {
  it("calls get_dashboard_data and shows the server's per-group balance", async () => {
    const p = await profile();
    expect(h.rpc).toHaveBeenCalledWith("get_dashboard_data");
    expect(p.groups.map((g) => [g.group_id, g.net_balance])).toEqual([
      ["g-1", 75],
      ["g-2", -25],
    ]);
  });

  it("derives the totals from those balances, not from a second computation", async () => {
    const p = await profile();
    expect(p.stats.balanceTotals.owedToMe).toEqual([{ currency: "USD", minor: 7500 }]);
    expect(p.stats.balanceTotals.iOwe).toEqual([{ currency: "USD", minor: 2500 }]);
    expect(p.stats.balanceTotals.net).toEqual([{ currency: "USD", minor: 5000 }]);
  });

  it("keeps the other-currency bucket out of the balance and out of the totals", async () => {
    const p = await profile();
    // 75 + 40 would be the old mixed number; 75 is the USD bucket only.
    expect(p.groups[0].net_balance).toBe(75);
    expect(p.stats.balanceTotals.owedToMe).toEqual([{ currency: "USD", minor: 7500 }]);
  });

  it("never reads expense_splits or settlements, which is what the old arithmetic was built on", async () => {
    await profile();
    // Without this the assertion below would be vacuous: the old hook bailed out before reaching the
    // split queries when it found no membership rows, so only the RPC call proves the new path ran.
    expect(h.rpc).toHaveBeenCalledWith("get_dashboard_data");
    expect(h.tablesRead).not.toContain("expense_splits");
    expect(h.tablesRead).not.toContain("settlements");
  });

  it("counts active groups with left_at filtered, the use-profile half of #122", async () => {
    const p = await profile();
    expect(h.tablesRead).toContain("group_members");
    expect(p.stats.totalGroups).toBe(1);
    // The count is only right because of this filter, so it is asserted on the builder itself: the
    // stub returns 1 whatever the chain does, which is why this test used to pass without it.
    expect(h.chainCalls).toContainEqual({
      table: "group_members",
      method: "is",
      args: ["left_at", null],
    });
  });

  it("surfaces a failed get_dashboard_data instead of rendering an empty profile", async () => {
    h.rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    const p = await profile();
    expect(p.error).toBeTruthy();
    expect(p.groups).toEqual([]);
  });

  it("still lists the profile's recent activity from expenses it paid", async () => {
    await profile();
    expect(h.tablesRead).toContain("expenses");
  });

  it("asks the group for its currency and carries it onto the activity row (#112)", async () => {
    // Without the currency the activity log formatted every row as dollars. The select and the row are
    // asserted together: a currency in the select that the mapping drops would still read as dollars.
    h.from.mockImplementation((table: string) => {
      h.tablesRead.push(table);
      if (table === "profiles") {
        return builder(table, {
          data: {
            id: ME,
            username: "kli",
            full_name: "Kli Mixico",
            display_name: "Kli",
            avatar_url: null,
            bio: null,
            created_at: "2026-01-01T00:00:00Z",
            is_public: true,
          },
          error: null,
        });
      }
      if (table === "group_members") return builder(table, { count: 1, error: null });
      if (table === "expenses") {
        return builder(table, {
          data: [
            {
              id: "e1",
              name: "Sushi",
              amount: "1234.00",
              created_at: "2026-12-10T10:00:00Z",
              group_id: "g-1",
              groups: { name: "Tokyo", currency: "JPY" },
            },
          ],
          error: null,
        });
      }
      return builder(table, { data: [], error: null });
    });

    const p = await profile();

    expect(h.chainCalls).toContainEqual({
      table: "expenses",
      method: "select",
      args: ["id, name, amount, created_at, group_id, groups:group_id(name, currency)"],
    });
    expect(p.activities[0]).toMatchObject({ name: "Sushi", amount: 1234, currency: "JPY" });
  });
});

// #402: the share link was built as `${origin}/dashboard/profile/<id>`, which is not a route in this
// app - the middleware redirects it to the default locale. An Arabic user's copied link, Web Share
// payload and QR code therefore opened in English. Nothing threw and the page resolved, which is why
// it survived: the share was silently localised wrong rather than broken.
describe("#402 the profile share link carries the active locale", () => {
  it("prefixes the link with the Arabic locale on an Arabic session", async () => {
    h.locale = "ar";
    const p = await profile();

    expect(p.profileUrl).toBe(`${window.location.origin}/ar/dashboard/profile/${ME}`);
  });

  it("prefixes the link with the English locale on an English session", async () => {
    h.locale = "en";
    const p = await profile();

    expect(p.profileUrl).toBe(`${window.location.origin}/en/dashboard/profile/${ME}`);
  });

  it("never builds a link without a locale segment", async () => {
    h.locale = "ar";
    const p = await profile();

    // The old shape exactly: origin, then /dashboard/profile/. A regex rather than a prefix test, so
    // it fails on any origin and names the defect rather than the host.
    expect(p.profileUrl).not.toMatch(/^https?:\/\/[^/]+\/dashboard\/profile\//);
  });
});
