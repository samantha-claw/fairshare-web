// @vitest-environment jsdom
// #47: a hook that loses its session must send the visitor to the locale-aware router, carrying the
// page they were on. Before this, five hooks imported `useRouter` from `next/navigation`, whose
// `replace("/login")` ignores the `[locale]` segment: an Arabic user on /ar/dashboard/... landed on
// /en/login, in English, with their place gone.
//
// Both routers are mocked with separate spies, so this fails if a hook goes back to the wrong one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({
  i18nReplace: vi.fn(),
  i18nPush: vi.fn(),
  plainReplace: vi.fn(),
  plainPush: vi.fn(),
  pathname: "/dashboard/groups/2012fe54-a3cb-47a6-9124-5f36e0b669f5",
  getUser: vi.fn(),
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ replace: h.i18nReplace, push: h.i18nPush, refresh: vi.fn() }),
  usePathname: () => h.pathname,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: h.plainReplace, push: h.plainPush, refresh: vi.fn() }),
  usePathname: () => h.pathname,
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: { getUser: h.getUser },
    rpc: async () => ({ data: null, error: null }),
    channel: () => ({ on: () => ({ subscribe: () => ({}) }) }),
    removeChannel: () => {},
  }),
}));

import { useDashboard } from "@/hooks/use-dashboard";

beforeEach(() => {
  h.i18nReplace.mockReset();
  h.i18nPush.mockReset();
  h.plainReplace.mockReset();
  h.plainPush.mockReset();
  h.getUser.mockResolvedValue({ data: { user: null }, error: { message: "no session" } });
  window.history.replaceState({}, "", "/en/dashboard/groups/2012fe54-a3cb-47a6-9124-5f36e0b669f5?tab=expenses");
});

afterEach(cleanup);

describe("#47 a lost session redirects through the locale-aware router", () => {
  it("uses the i18n router, not next/navigation", async () => {
    renderHook(() => useDashboard());

    await waitFor(() => expect(h.i18nReplace).toHaveBeenCalled());
    expect(h.plainReplace).not.toHaveBeenCalled();
  });

  it("carries the page and its query as ?next=, so the round trip returns there", async () => {
    renderHook(() => useDashboard());

    await waitFor(() => expect(h.i18nReplace).toHaveBeenCalled());
    const target = `${h.pathname}?tab=expenses`;
    expect(h.i18nReplace).toHaveBeenCalledWith(`/login?next=${encodeURIComponent(target)}`);
  });
});
