// @vitest-environment jsdom
// #110 — a profile the viewer may not read and a profile that does not exist arrive as the same
// thing: no row. The `profiles` SELECT policy decides, and nothing in the response says which
// happened. These pin the three halves that can be checked without a server: the hook reports a
// code instead of an English sentence, the page stops claiming the account is gone, and no raw
// error text reaches the screen.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";

const ME = "11111111-2222-3333-4444-555555555555";
const OTHER = "99999999-8888-7777-6666-555555555555";

const h = vi.hoisted(() => ({
  profileError: null as null | { message: string; code?: string },
  from: vi.fn(),
}));

vi.mock("@/i18n/navigation", () => {
  // One stable router: a new object per render would rebuild the hook's fetch callback every pass
  // and the effect would restart forever.
  const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn() };
  return { useRouter: () => router, usePathname: () => "/dashboard/profile", Link: "a" };
});

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  // #402: the hook reads the active locale to build the share link, so the mock has to provide it.
  useLocale: () => "en",
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock("@/lib/supabase/client", () => {
  // One stable client, for the same reason as the router.
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: ME } }, error: null }) },
    rpc: async () => ({ data: { profile: null, groups: [], recent_expenses: [] }, error: null }),
    from: (table: string) => h.from(table),
  };
  return { createClient: () => client };
});

import { useProfile } from "@/hooks/use-profile";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

const ROW = {
  id: ME,
  username: "me",
  full_name: null,
  display_name: "Me",
  avatar_url: null,
  bio: null,
  created_at: "2026-01-01T00:00:00Z",
  is_public: true,
};

// A query-builder stub: every method returns itself, the chain settles on await, and an `eq` on the
// other user's id marks the read as the target profile so the fixture can fail only that one.
function builder(table: string, fail: boolean) {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in", "is", "or", "order", "limit", "single", "maybeSingle"]) {
    chain[method] = () => chain;
  }
  (chain as { then?: unknown }).then = (resolve: (value: unknown) => unknown) => {
    if (table === "profiles" && fail) {
      return resolve({
        data: null,
        error: h.profileError ?? { message: "no rows", code: "PGRST116" },
      });
    }
    if (table === "profiles") return resolve({ data: ROW, error: null });
    if (table === "group_members") return resolve({ count: 0, error: null });
    return resolve({ data: [], error: null });
  };
  return chain;
}

beforeEach(() => {
  h.profileError = null;
  h.from.mockReset();
  h.from.mockImplementation((table: string) => builder(table, false));
});

afterEach(() => cleanup());

describe("#110 a profile the viewer cannot read", () => {
  it("reports a code for a row that comes back empty, not an English sentence", async () => {
    h.from.mockImplementation((table: string) =>
      builder(table, table === "profiles")
    );
    // Only the target read fails; the signed-in user's own row still resolves.
    h.from.mockImplementation((table: string) => {
      if (table !== "profiles") return builder(table, false);
      const chain: Record<string, unknown> = {};
      let target = false;
      for (const method of ["select", "eq", "in", "is", "or", "order", "limit", "single", "maybeSingle"]) {
        chain[method] = (...args: unknown[]) => {
          if (method === "eq" && args[0] === "id" && args[1] === OTHER) target = true;
          return chain;
        };
      }
      (chain as { then?: unknown }).then = (resolve: (value: unknown) => unknown) =>
        target
          ? resolve({ data: null, error: { message: "no rows", code: "PGRST116" } })
          : resolve({ data: ROW, error: null });
      return chain;
    });

    const { result } = renderHook(() => useProfile({ userId: OTHER }));
    await waitFor(() => expect(result.current.error).not.toBeNull());

    expect(result.current.error).toBe("unavailable");
    expect(result.current.loading).toBe(false);
    expect(result.current.profile).toBeNull();
  });

  it("keeps a real failure apart from an unreadable row, and does not leak the message", async () => {
    h.profileError = { message: "network down" };
    h.from.mockImplementation((table: string) => {
      if (table !== "profiles") return builder(table, false);
      const chain: Record<string, unknown> = {};
      let target = false;
      for (const method of ["select", "eq", "in", "is", "or", "order", "limit", "single", "maybeSingle"]) {
        chain[method] = (...args: unknown[]) => {
          if (method === "eq" && args[0] === "id" && args[1] === OTHER) target = true;
          return chain;
        };
      }
      (chain as { then?: unknown }).then = (resolve: (value: unknown) => unknown) =>
        target
          ? resolve({ data: null, error: h.profileError })
          : resolve({ data: ROW, error: null });
      return chain;
    });

    const { result } = renderHook(() => useProfile({ userId: OTHER }));
    await waitFor(() => expect(result.current.error).not.toBeNull());

    expect(result.current.error).toBe("load-failed");
    expect(String(result.current.error)).not.toContain("network down");
  });
});

describe("#110 the empty state", () => {
  it("does not claim the account is gone, and does not print the error code", () => {
    const page = read("app/[locale]/dashboard/profile/[id]/page.tsx");
    expect(page).toContain('t("profileUnavailable")');
    expect(page).toContain('t("profileUnavailableDesc")');
    expect(page).not.toContain("userNotFound");
    // The condition may still read `p.error`; what must not happen is rendering it as text.
    expect(page).not.toContain("{p.error");
  });

  it("no longer puts an English sentence in the hook's error state", () => {
    const hook = read("hooks/use-profile.ts");
    expect(hook).not.toContain("User not found or profile is private");
    expect(hook).toContain('"unavailable"');
    expect(hook).toContain('"load-failed"');
  });

  it("says the same honest thing in both catalogs, and drops the claim that it is gone", () => {
    const en = JSON.parse(read("messages/en.json"));
    const ar = JSON.parse(read("messages/ar.json"));

    for (const catalog of [en, ar]) {
      expect(catalog.profile.profileUnavailable).toBeTruthy();
      expect(catalog.profile.profileUnavailableDesc).toBeTruthy();
      expect(catalog.profile.userNotFound).toBeUndefined();
      expect(catalog.profile.notFoundDesc).toBeUndefined();
      expect(catalog.profile.notFound).toBeUndefined();
    }

    expect(ar.profile.profileUnavailable).not.toBe(en.profile.profileUnavailable);
    expect(ar.profile.profileUnavailableDesc).not.toBe(en.profile.profileUnavailableDesc);
  });
});
