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

// #661 removed the page's money, and with it every read that fed it: the `get_dashboard_data` RPC,
// the `group_members` count, the unbounded `expenses` sum and the last-ten join. These replace the
// cases that asserted those reads - the coverage is inverted rather than dropped, so a later change
// that quietly reintroduces a query has to fail a test rather than pass one.
describe("#661 useProfile reads nothing the page no longer renders", () => {
  it("does not call get_dashboard_data", async () => {
    await profile();
    expect(h.rpc).not.toHaveBeenCalledWith("get_dashboard_data");
  });

  it("reads no table for money: no expenses, no group_members", async () => {
    await profile();
    expect(h.tablesRead).not.toContain("expenses");
    expect(h.tablesRead).not.toContain("group_members");
    expect(h.tablesRead).not.toContain("expense_splits");
    expect(h.tablesRead).not.toContain("settlements");
  });

  it("returns no groups, activities or stats for a page to render", async () => {
    const p = await profile();
    expect(p).not.toHaveProperty("groups");
    expect(p).not.toHaveProperty("activities");
    expect(p).not.toHaveProperty("stats");
  });

  it("still loads the profile itself", async () => {
    const p = await profile();
    expect(p.profile?.username).toBe("kli");
    expect(p.loading).toBe(false);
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
