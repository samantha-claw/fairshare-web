// @vitest-environment jsdom
// #160 — a group id that does not resolve used to put the hook's own English sentence on screen
// and offered a history-back button. These pin the three halves that can be checked without a
// server: the hook reports a code, the page says two different things for two different failures,
// and the way out is a link whose label matches where it goes.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({ rpcFails: false }));

vi.mock("next/navigation", () => {
  // A stable router, like the real one: a new object per render would re-create the hook's fetch
  // callback on every pass and the effect would restart forever.
  const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn() };
  return { useRouter: () => router };
});

// #47: the hooks now redirect through next-intl's router, which prefixes the active locale.
vi.mock("@/i18n/navigation", () => {
  const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() };
  return { useRouter: () => router, usePathname: () => "/dashboard/groups/g", Link: "a" };
});

vi.mock("@/lib/supabase/client", () => {
  // One stable client, for the same reason as the router.
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "11111111-2222-3333-4444-555555555555" } }, error: null }) },
    rpc: async () => (h.rpcFails ? { data: null, error: { message: "network down" } } : { data: null, error: null }),
  };
  return { createClient: () => client };
});

import { useGroupData } from "../hooks/group/use-group-data";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

beforeEach(() => { h.rpcFails = false; });
afterEach(() => cleanup());

describe("#160 a group that does not resolve", () => {
  it("reports a code for a missing group, not an English sentence", async () => {
    const { result } = renderHook(() => useGroupData("missing-group"));
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error).toBe("not-found");
    expect(result.current.loading).toBe(false);
  });

  it("keeps a real failure apart from a missing group, and does not leak the thrown message", async () => {
    h.rpcFails = true;
    const { result } = renderHook(() => useGroupData("some-group"));
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error).toBe("load-failed");
    expect(result.current.error).not.toContain("network down");
  });

  it("stops offering a history-back handler now that the page links out", () => {
    const hook = read("hooks/group/use-group-data.ts");
    expect(hook).not.toContain("goBack");
  });
});

describe("#160 the error card", () => {
  it("says the group is gone only when it is gone", () => {
    const page = read("app/[locale]/dashboard/groups/[id]/page.tsx");
    expect(page).toContain('data.error === "not-found"');
    expect(page).toContain("t('groups.groupNotFound')");
    expect(page).toContain("t('errors.errorLoading'");
    expect(page).not.toContain("{data.error ||");
  });

  it("links to the groups list with a label that says so", () => {
    const page = read("app/[locale]/dashboard/groups/[id]/page.tsx");
    expect(page).toMatch(/<Link\s+href="\/dashboard\/groups"/);
    expect(page).toContain("t('groups.backToGroups')");
    expect(page).not.toContain("onClick={data.goBack}");
    for (const locale of ["en", "ar"]) {
      const messages = JSON.parse(read(`messages/${locale}.json`));
      expect(messages.groups.backToGroups).toBeTruthy();
    }
  });
});
