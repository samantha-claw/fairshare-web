// @vitest-environment jsdom
// #160 — a group id that does not resolve used to put the hook's own English sentence on screen
// and offered a history-back button. These pin the two halves that can be checked without a server:
// the hook reports a code, and the page translates it and links out instead of going back in history.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";

vi.mock("next/navigation", () => {
  // A stable router, like the real one: a new object per render would re-create the hook's fetch
  // callback on every pass and the effect would restart forever.
  const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn() };
  return { useRouter: () => router };
});

vi.mock("@/lib/supabase/client", () => {
  // One stable client: the hook's fetch is a useCallback over `supabase`, so a new object per render
  // would restart it on every pass and nothing would ever settle.
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "11111111-2222-3333-4444-555555555555" } }, error: null }) },
    // Both RPCs answer "nothing there", which is what a deleted group or a typo looks like.
    rpc: async () => ({ data: null, error: null }),
  };
  return { createClient: () => client };
});

import { useGroupData } from "../hooks/group/use-group-data";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

afterEach(() => cleanup());

describe("#160 a group that does not resolve", () => {
  it("reports a code, not an English sentence, so the page can translate it", async () => {
    const { result } = renderHook(() => useGroupData("missing-group"));
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error).toBe("not-found");
    expect(result.current.loading).toBe(false);
  });

  it("renders the translated message and a link out, not a raw string and a history button", () => {
    const page = read("app/[locale]/dashboard/groups/[id]/page.tsx");
    expect(page).toContain("t('groups.groupNotFound')");
    expect(page).not.toContain("{data.error ||");
    expect(page).toMatch(/<Link\s+href="\/dashboard\/groups"/);
    expect(page).not.toContain("onClick={data.goBack}");
  });
});
