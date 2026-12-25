// @vitest-environment jsdom
// #492: the friend-request cancel outcome toasted `t("notifications.requestNoLongerPending")` through a
// translator bound to `toasts`, so it asked for `toasts.notifications.requestNoLongerPending`, which
// exists in neither catalogue - and next-intl's default fallback prints the key path. The user read
// "toasts.notifications.requestNoLongerPending" instead of the sentence.
//
// This asserts what reaches the user: the toast text is the catalogue sentence. The translator mock
// behaves like the real one for a missing key - it returns the path it was asked for - so putting the
// call back under `toasts` fails here rather than passing on a string comparison.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ME = "11111111-2222-3333-4444-555555555555";
const THEM = "99999999-8888-7777-6666-555555555555";

const h = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn(), success: vi.fn(), outcome: "no-longer-pending" }));

const catalogue = JSON.parse(readFileSync(join(process.cwd(), "messages/en.json"), "utf8"));
const at = (path: string): unknown =>
  path.split(".").reduce<unknown>((node, key) => (node && typeof node === "object" ? (node as Record<string, unknown>)[key] : undefined), catalogue);

vi.mock("next-intl", () => ({
  // #402: the profile hook reads the active locale to build the share link.
  useLocale: () => "en",
  useTranslations: (namespace?: string) => (key: string, values?: Record<string, unknown>) => {
    const path = namespace ? `${namespace}.${key}` : key;
    const found = at(path);
    // The real behaviour when a key is missing: the path is what reaches the screen.
    if (typeof found !== "string") return path;
    return values ? found.replace(/\{(\w+)\}/g, (whole, k: string) => String(values[k] ?? whole)) : found;
  },
}));

vi.mock("@/i18n/navigation", () => {
  const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn() };
  return { useRouter: () => router, usePathname: () => "/dashboard/profile", Link: "a" };
});

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ info: h.info, error: h.error, success: h.success }),
}));

vi.mock("@/lib/friend-requests", () => ({
  cancelOutgoingRequest: async () => h.outcome,
}));

vi.mock("@/lib/supabase/client", () => {
  const builder = () => {
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "maybeSingle", "single", "order", "limit", "in"]) chain[m] = () => chain;
    chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(resolve);
    return chain;
  };
  return {
    createClient: () => ({
      auth: { getUser: async () => ({ data: { user: { id: ME } }, error: null }) },
      rpc: async () => ({ data: null, error: null }),
      from: () => builder(),
    }),
  };
});

import { useProfile } from "@/hooks/use-profile";

beforeEach(() => { h.info.mockReset(); h.error.mockReset(); h.success.mockReset(); h.outcome = "no-longer-pending"; });
afterEach(cleanup);

describe("#492 the cancel outcome says the sentence, not the key path", () => {
  it("toasts the catalogue sentence when the request is no longer pending", async () => {
    const { result } = renderHook(() => useProfile({ userId: THEM }));
    await waitFor(() => expect(result.current.currentUserId).toBe(ME));

    await result.current.handleCancelRequest();

    expect(h.info).toHaveBeenCalled();
    const message = h.info.mock.calls[0][0];
    expect(message).toBe("This request is no longer pending.");
    expect(message).not.toContain("notifications.");
  });
});
