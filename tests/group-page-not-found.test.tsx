// @vitest-environment node
// #460: a well-formed group id that does not exist - or one the signed-in user cannot see - used to
// answer 200 with the app shell, because the only existence check ran in the browser. The decision
// now happens on the server, in the layout above the page, and this pins that decision: a miss calls
// `notFound()`, a hit renders.
//
// What this does not measure: the status on the wire. A group path needs a signed-in session to
// reach the server check at all, and this repo has no seeded session in CI yet (#460 says so), so
// the 404 itself is unverified here and the PR says so rather than claiming a status nobody
// measured.
import { beforeEach, describe, expect, it, vi } from "vitest";

const notFound = vi.fn(() => {
  // Next's own notFound throws to unwind the render; the mock does the same so a wrapper that keeps
  // going after a miss cannot pass this test.
  throw new Error("NEXT_NOT_FOUND");
});

const maybeSingle = vi.fn();
const eq = vi.fn(() => ({ maybeSingle }));
const select = vi.fn(() => ({ eq }));
const from = vi.fn(() => ({ select }));

vi.mock("next/navigation", () => ({ notFound: () => notFound() }));
// The real `createClient` in lib/supabase/server.ts is async, so the mock returns a promise too.
// A mock that returned a plain object let a missing `await` pass four tests while the page would
// have thrown at runtime; with a promise, the missing await fails the suite itself rather than
// waiting for tsc to notice the type.
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from }),
}));

import GroupLayout from "@/app/[locale]/dashboard/groups/[id]/layout";

const children = { type: "div", props: { children: "group page" }, key: null } as never;

beforeEach(() => {
  notFound.mockClear();
  from.mockClear();
  select.mockClear();
  eq.mockClear();
  maybeSingle.mockReset();
});

describe("#460 the group layout decides whether the group exists", () => {
  it("answers not found when the signed-in user cannot see the row", async () => {
    maybeSingle.mockResolvedValueOnce({ data: null, error: null });

    await expect(GroupLayout({ children, params: { id: "unknown-group" } })).rejects.toThrow(
      "NEXT_NOT_FOUND"
    );
    expect(notFound).toHaveBeenCalledTimes(1);
  });

  it("reads the row the request named, with the user's own client", async () => {
    maybeSingle.mockResolvedValueOnce({ data: { id: "known-group" }, error: null });

    await GroupLayout({ children, params: { id: "known-group" } });

    expect(from).toHaveBeenCalledWith("groups");
    expect(select).toHaveBeenCalledWith("id");
    expect(eq).toHaveBeenCalledWith("id", "known-group");
  });

  it("renders the page when the row is visible to the user", async () => {
    maybeSingle.mockResolvedValueOnce({ data: { id: "known-group" }, error: null });

    await expect(GroupLayout({ children, params: { id: "known-group" } })).resolves.toBe(children);
    expect(notFound).not.toHaveBeenCalled();
  });

  it("fails loudly on a read error instead of calling the group absent", async () => {
    const outage = new Error("connection reset");
    maybeSingle.mockResolvedValueOnce({ data: null, error: outage });

    await expect(GroupLayout({ children, params: { id: "known-group" } })).rejects.toBe(outage);
    expect(notFound).not.toHaveBeenCalled();
  });
});
