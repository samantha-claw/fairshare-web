// @vitest-environment jsdom
// #40 at the hook: the group row and the membership rows are two writes, so the second one can fail
// after the first has landed. A group with no membership row is unreachable in the app — the detail
// page goes through get_group_details, which raises "Not a member of this group", and the dashboard
// lists groups by joining group_members — so the failure has to be reported and the row discarded,
// not logged and redirected past. These tests fail if the guard is removed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { FormEvent } from "react";

const ME = "11111111-2222-3333-4444-555555555555";
const GROUP_ID = "99999999-8888-7777-6666-555555555555";

const h = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  from: vi.fn(),
  membersError: null as null | { message: string; code?: string },
  deleteResult: { data: [{ id: "99999999-8888-7777-6666-555555555555" }], error: null } as {
    data: unknown;
    error: unknown;
  },
  inserts: [] as unknown[],
  deletedIds: [] as unknown[],
  deleteRejects: false,
}));

// The hook keeps `supabase` and `router` in useCallback deps, and the real createClient is a module
// singleton, so these mocks have to hand back stable objects. A fresh object per call re-creates the
// callback on every render and the mount effect never settles.
vi.mock("next/navigation", () => {
  const router = { push: h.push, replace: h.replace, refresh: () => {} };
  return { useRouter: () => router };
});

// #47: the hooks now redirect through next-intl's router; the same spies are kept so the assertions
// about where the hook sent the user still hold.
vi.mock("@/i18n/navigation", () => {
  // One stable router: a fresh object per render rebuilds the hook's callbacks and the effect loops.
  const stableRouter = { push: h.push, replace: h.replace, refresh: () => {} };
  return {
    useRouter: () => stableRouter,
    usePathname: () => "/dashboard/groups/new",
    Link: "a",
  };
});

vi.mock("@/lib/supabase/client", () => {
  const client = {
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: "11111111-2222-3333-4444-555555555555" } } },
        error: null,
      }),
    },
    from: h.from,
  };
  return { createClient: () => client };
});

import {
  useCreateGroup,
  GROUP_MEMBERS_FAILED,
  GROUP_CLEANUP_FAILED,
  GROUP_OUTCOME_UNCONFIRMED,
} from "@/hooks/use-create-group";

type Call = { method: string; args: unknown[] };

// A query-builder stub: every method returns the chain, the chain settles on await, and the shape it
// settles on depends on the table and the methods used, so `insert().select().single()` and
// `delete().eq().select()` can both be exercised from one mock.
function makeChain(table: string) {
  const calls: Call[] = [];
  const chain: Record<string, unknown> = {};

  for (const method of ["select", "eq", "or", "in", "insert", "delete", "upsert", "single"]) {
    chain[method] = (...args: unknown[]) => {
      if (method === "insert" && table === "groups") h.inserts.push(args[0]);
      if (method === "eq" && table === "groups" && calls.some((c) => c.method === "delete")) {
        h.deletedIds.push(args[1]);
      }
      calls.push({ method, args });
      return chain;
    };
  }

  (chain as { then?: unknown }).then = (
    resolve: (value: unknown) => unknown,
    reject: (reason: unknown) => unknown
  ) => {
    const methods = calls.map((c) => c.method);
    let result: unknown = { data: null, error: null };

    if (table === "friendships") {
      result = { data: [], error: null };
    } else if (table === "groups" && methods.includes("insert")) {
      result = { data: { id: GROUP_ID }, error: null };
    } else if (table === "groups" && methods.includes("delete")) {
      if (h.deleteRejects) return reject(new Error("network down"));
      result = h.deleteResult;
    } else if (table === "group_members") {
      result = { data: null, error: h.membersError };
    }

    return Promise.resolve(result).then(resolve);
  };

  return chain;
}

async function submit() {
  const { result } = renderHook(() => useCreateGroup());
  await waitFor(() => expect(result.current.loading).toBe(false));

  act(() => {
    result.current.setName("Trip");
  });

  await act(async () => {
    await result.current.handleSubmit({ preventDefault: () => {} } as unknown as FormEvent);
  });

  return result;
}

beforeEach(() => {
  h.push.mockReset();
  h.replace.mockReset();
  h.from.mockReset();
  h.inserts.length = 0;
  h.deletedIds.length = 0;
  h.membersError = null;
  h.deleteRejects = false;
  h.deleteResult = { data: [{ id: GROUP_ID }], error: null };

  h.from.mockImplementation((table: string) => makeChain(table));
});

afterEach(() => {
  cleanup();
});

describe("#40 group creation", () => {
  it("does not redirect when the members write fails, and discards the group it just created", async () => {
    h.membersError = { message: "permission denied for table group_members", code: "42501" };

    const result = await submit();

    expect(h.push).not.toHaveBeenCalled();
    expect(h.deletedIds).toEqual([GROUP_ID]);
    // A code, not a sentence: the page translates it, so an Arabic screen is not shown English.
    expect(result.current.errors.general).toBe(GROUP_MEMBERS_FAILED);
  });

  it("keeps the form usable after a failed creation, so the user can retry", async () => {
    h.membersError = { message: "permission denied for table group_members", code: "42501" };

    const result = await submit();

    await act(async () => {
      await result.current.handleSubmit({ preventDefault: () => {} } as unknown as FormEvent);
    });

    // A second attempt reaches the database, which it cannot do if the submit guard stayed locked.
    expect(h.inserts).toHaveLength(2);
    expect(h.push).not.toHaveBeenCalled();
  });

  it.each([
    ["the delete errors", { data: null, error: { message: "permission denied for table groups" } }],
    ["the delete matches no row", { data: [], error: null }],
  ])("reports the leftover group when %s", async (_label, deleteResult) => {
    h.membersError = { message: "permission denied for table group_members", code: "42501" };
    h.deleteResult = deleteResult as { data: unknown; error: unknown };

    const result = await submit();

    expect(h.push).not.toHaveBeenCalled();
    expect(result.current.errors.general).toBe(GROUP_CLEANUP_FAILED);
  });

  it("reports the leftover group when the delete rejects instead of returning an error", async () => {
    // A rejection skips the response entirely. Without a catch around the delete this path would
    // surface a raw provider error and never tell the user the row was left behind.
    h.membersError = { message: "permission denied for table group_members", code: "42501" };
    h.deleteRejects = true;

    const result = await submit();

    expect(h.push).not.toHaveBeenCalled();
    expect(result.current.errors.general).toBe(GROUP_CLEANUP_FAILED);
  });

  it("reports an unconfirmed outcome when the members write failed without a server answer", async () => {
    // A transport failure resolves as { error, data: null, status: 0 } and carries no Postgres code,
    // so the write may have committed before the connection dropped. The message must not claim the
    // group is empty, that it was deleted, or that it will not appear.
    h.membersError = { message: "TypeError: Failed to fetch", code: "" };
    h.deleteResult = { data: null, error: { message: "TypeError: Failed to fetch" } };

    const result = await submit();

    expect(h.push).not.toHaveBeenCalled();
    expect(result.current.errors.general).toBe(GROUP_OUTCOME_UNCONFIRMED);
  });

  it("still says the group was not created when the row was verifiably removed", async () => {
    // The delete returned the row, so no group exists whatever the members write did: the foreign key
    // from group_members cascades, so a committed membership cannot keep the row alive.
    h.membersError = { message: "TypeError: Failed to fetch", code: "" };
    h.deleteResult = { data: [{ id: GROUP_ID }], error: null };

    const result = await submit();

    expect(result.current.errors.general).toBe(GROUP_MEMBERS_FAILED);
    expect(h.push).not.toHaveBeenCalled();
  });

  it("never shows the group id to the user", async () => {
    h.membersError = { message: "permission denied for table group_members", code: "42501" };
    h.deleteResult = { data: [], error: null };

    const result = await submit();

    expect(result.current.errors.general).not.toContain(GROUP_ID);
  });

  it("still redirects to the new group when both writes succeed", async () => {
    const result = await submit();

    expect(h.push).toHaveBeenCalledWith(`/dashboard/groups/${GROUP_ID}`);
    expect(h.deletedIds).toEqual([]);
    expect(result.current.errors.general).toBeUndefined();
  });
});
