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
  membersError: null as null | { message: string },
  deleteResult: { data: [{ id: "99999999-8888-7777-6666-555555555555" }], error: null } as {
    data: unknown;
    error: unknown;
  },
  inserts: [] as unknown[],
  deletedIds: [] as unknown[],
}));

// The hook keeps `supabase` and `router` in useCallback deps, and the real createClient is a module
// singleton, so these mocks have to hand back stable objects. A fresh object per call re-creates the
// callback on every render and the mount effect never settles.
vi.mock("next/navigation", () => {
  const router = { push: h.push, replace: h.replace, refresh: () => {} };
  return { useRouter: () => router };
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

import { useCreateGroup } from "@/hooks/use-create-group";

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

  (chain as { then?: unknown }).then = (resolve: (value: unknown) => unknown) => {
    const methods = calls.map((c) => c.method);
    let result: unknown = { data: null, error: null };

    if (table === "friendships") {
      result = { data: [], error: null };
    } else if (table === "groups" && methods.includes("insert")) {
      result = { data: { id: GROUP_ID }, error: null };
    } else if (table === "groups" && methods.includes("delete")) {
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
  h.deleteResult = { data: [{ id: GROUP_ID }], error: null };

  h.from.mockImplementation((table: string) => makeChain(table));
});

afterEach(() => {
  cleanup();
});

describe("#40 group creation", () => {
  it("does not redirect when the members write fails, and discards the group it just created", async () => {
    h.membersError = { message: "new row violates row-level security policy" };

    const result = await submit();

    expect(h.push).not.toHaveBeenCalled();
    expect(h.deletedIds).toEqual([GROUP_ID]);
    expect(result.current.errors.general).toMatch(/the group was not created/i);
  });

  it("keeps the form usable after a failed creation, so the user can retry", async () => {
    h.membersError = { message: "new row violates row-level security policy" };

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
  ])("says the group could not be removed when %s", async (_label, deleteResult) => {
    h.membersError = { message: "new row violates row-level security policy" };
    h.deleteResult = deleteResult as { data: unknown; error: unknown };

    const result = await submit();

    expect(h.push).not.toHaveBeenCalled();
    expect(result.current.errors.general).toMatch(/could not be removed/i);
    // The id is the only handle anyone has for repairing the row, so it has to reach the user.
    expect(result.current.errors.general).toContain(GROUP_ID);
  });

  it("still redirects to the new group when both writes succeed", async () => {
    const result = await submit();

    expect(h.push).toHaveBeenCalledWith(`/dashboard/groups/${GROUP_ID}`);
    expect(h.deletedIds).toEqual([]);
    expect(result.current.errors.general).toBeUndefined();
  });
});
