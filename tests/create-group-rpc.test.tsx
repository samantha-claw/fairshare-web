// @vitest-environment jsdom
// #41 at the hook: creation is one call to `create_group`
// (supabase/migrations/20261212380000_create_group_rpc.sql), which writes the group row, the owner's
// membership row and the friends' rows in one plpgsql transaction. The hook must therefore write no
// table itself, must read the id out of the scalar the function returns, and must report a failure
// without navigating.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { FormEvent } from "react";

const ME = "11111111-2222-3333-4444-555555555555";
const GROUP_ID = "99999999-8888-7777-6666-555555555555";
const FRIEND = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

const h = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  rpc: vi.fn(),
  tables: [] as string[],
  friends: false,
  readError: null as unknown,
  result: { data: null as unknown, error: null as unknown },
}));

vi.mock("@/i18n/navigation", () => {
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
    rpc: h.rpc,
    // The only reads the hook makes. Anything else showing up here is a write this change removed.
    from: (table: string) => {
      h.tables.push(table);
      const chain: Record<string, unknown> = {};
      for (const method of ["select", "or", "eq", "in"]) chain[method] = () => chain;
      const rows =
        table === "friendships" && h.friends
          ? [{ requester_id: ME, receiver_id: FRIEND }]
          : table === "profiles" && h.friends
            ? [{ id: FRIEND, display_name: "Sam", username: "sam", avatar_url: "" }]
            : [];
      (chain as { then?: unknown }).then = (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: rows, error: h.readError }).then(resolve);
      return chain;
    },
  };
  return { createClient: () => client };
});

import {
  useCreateGroup,
  GROUP_CREATE_FAILED,
  GROUP_FRIENDS_LOAD_FAILED,
  GROUP_MEMBER_ACCOUNT_DELETED,
  GROUP_OUTCOME_UNCONFIRMED,
} from "@/hooks/use-create-group";
import { createGroupSchema, GROUP_NAME_MAX_LENGTH } from "@/lib/validations";

const submitEvent = { preventDefault: () => {} } as unknown as FormEvent;

async function submit() {
  const { result } = renderHook(() => useCreateGroup());
  await waitFor(() => expect(result.current.loading).toBe(false));

  act(() => {
    result.current.setName("Trip");
  });

  await act(async () => {
    await result.current.handleSubmit(submitEvent);
  });

  return result;
}

beforeEach(() => {
  h.push.mockReset();
  h.replace.mockReset();
  h.rpc.mockReset();
  h.tables.length = 0;
  h.friends = false;
  h.readError = null;
  h.result = { data: GROUP_ID, error: null };
  h.rpc.mockImplementation(async () => h.result);
});

afterEach(cleanup);

describe("#41 group creation goes through create_group", () => {
  it("calls the function once with the form's values", async () => {
    const { result } = renderHook(() => useCreateGroup());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.setName("  Trip  ");
      result.current.setDescription("Spring");
      result.current.setCurrency("EUR");
    });

    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });

    expect(h.rpc).toHaveBeenCalledTimes(1);
    expect(h.rpc.mock.calls[0][0]).toBe("create_group");
    expect(h.rpc.mock.calls[0][1]).toEqual({
      p_name: "Trip",
      p_description: "Spring",
      p_currency: "EUR",
      p_member_ids: [],
    });
  });

  it("sends a blank description as null rather than an empty string", async () => {
    const result = await submit();
    expect(result.current.errors.general).toBeUndefined();
    expect(h.rpc.mock.calls[0][1]).toMatchObject({ p_description: null });
  });

  it("passes the chosen friends and writes no table itself", async () => {
    h.friends = true;
    const { result } = renderHook(() => useCreateGroup());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.setName("Trip");
      result.current.selectAllFriends();
    });

    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });

    expect(h.rpc.mock.calls[0][1]).toMatchObject({ p_member_ids: [FRIEND] });
    // The owner's membership row and the friends' rows are the function's job now.
    expect(h.tables).not.toContain("groups");
    expect(h.tables).not.toContain("group_members");
  });

  it("reads the id out of the scalar the function returns and navigates to it", async () => {
    const result = await submit();

    expect(h.push).toHaveBeenCalledWith(`/dashboard/groups/${GROUP_ID}`);
    expect(result.current.errors.general).toBeUndefined();
  });

  it("does not navigate when the function returns a row shape instead of the id", async () => {
    // RETURNS uuid, so supabase-js hands back the value. An object here means the contract changed;
    // navigating with it would land on /dashboard/groups/undefined. There was no error, so the group
    // committed - the message must not claim otherwise.
    h.result = { data: { id: GROUP_ID }, error: null };

    const result = await submit();

    expect(h.push).not.toHaveBeenCalled();
    expect(result.current.errors.general).toBe(GROUP_OUTCOME_UNCONFIRMED);
  });

  it("reports a failed creation and does not navigate when the function raises", async () => {
    h.result = { data: null, error: { code: "P0001", message: "Too many members." } };

    const result = await submit();

    expect(h.push).not.toHaveBeenCalled();
    expect(result.current.errors.general).toBe(GROUP_CREATE_FAILED);
  });

  it("names the deleted-account guard as its own failure", async () => {
    h.result = { data: null, error: { code: "23514", message: "CANNOT_ADD_DELETED_ACCOUNT" } };

    const result = await submit();

    expect(h.push).not.toHaveBeenCalled();
    expect(result.current.errors.general).toBe(GROUP_MEMBER_ACCOUNT_DELETED);
  });

  it("does not read another check violation as a deleted account", async () => {
    // 23514 is generic check_violation: a currency CHECK raises the same SQLSTATE, and telling the user
    // somebody deleted their account would be wrong.
    h.result = {
      data: null,
      error: { code: "23514", message: 'new row violates check constraint "currency_code_format"' },
    };

    const result = await submit();

    expect(result.current.errors.general).toBe(GROUP_CREATE_FAILED);
  });

  it("reports an unconfirmed outcome when the call fails with no server answer", async () => {
    // A transport failure resolves as { error, data: null, status: 0 } with no Postgres code, so the
    // transaction may have committed before the connection dropped.
    h.result = { data: null, error: { message: "TypeError: Failed to fetch", code: "" } };

    const result = await submit();

    expect(h.push).not.toHaveBeenCalled();
    expect(result.current.errors.general).toBe(GROUP_OUTCOME_UNCONFIRMED);
  });

  it("reports an unconfirmed outcome, not a failed creation, on an empty answer", async () => {
    // No error means the function returned, so the group exists; only its id is missing.
    h.result = { data: null, error: null };

    const result = await submit();

    expect(h.push).not.toHaveBeenCalled();
    expect(result.current.errors.general).toBe(GROUP_OUTCOME_UNCONFIRMED);
  });

  it("reports a failed friends load as a code, not an English sentence (#212)", async () => {
    // The page translates whatever reaches `errors.general`. This failure happens before any group is
    // attempted, so it must not borrow a creation message either - it says the list did not load.
    h.readError = { code: "PGRST000", message: "TypeError: Failed to fetch" };

    const { result } = renderHook(() => useCreateGroup());
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.errors.general).toBe(GROUP_FRIENDS_LOAD_FAILED);
  });

  it("keeps the form usable after a failed creation, so the user can retry", async () => {
    h.result = { data: null, error: { code: "P0001", message: "Too many members." } };

    const result = await submit();

    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });

    expect(h.rpc).toHaveBeenCalledTimes(2);
    expect(h.push).not.toHaveBeenCalled();
  });

  it("never puts the provider message or the group id on the error slot", async () => {
    h.result = {
      data: null,
      error: { code: "P0001", message: "You can only add your friends to the group." },
    };

    const result = await submit();

    expect(result.current.errors.general).not.toContain(GROUP_ID);
    expect(result.current.errors.general).not.toContain("friends to the group");
  });

  it("stops a name the function would reject before making the call", async () => {
    // create_group raises 'Group name is too long.' over 80 characters. The form used to allow 100, so
    // a name of 81 to 100 passed here and failed there, after the request.
    expect(GROUP_NAME_MAX_LENGTH).toBe(80);
    expect(
      createGroupSchema.safeParse({ name: "a".repeat(GROUP_NAME_MAX_LENGTH), currency: "USD" }).success
    ).toBe(true);
    expect(
      createGroupSchema.safeParse({ name: "a".repeat(GROUP_NAME_MAX_LENGTH + 1), currency: "USD" })
        .success
    ).toBe(false);

    // Zod counts code points and char_length counts code points, so the limits agree on non-ASCII too:
    // 80 emoji are 80 characters to both, and 160 UTF-16 units to neither.
    const emoji = "\u{1F600}";
    expect(emoji.length).toBe(2);
    expect(createGroupSchema.safeParse({ name: emoji.repeat(80), currency: "USD" }).success).toBe(true);
    expect(createGroupSchema.safeParse({ name: emoji.repeat(81), currency: "USD" }).success).toBe(false);
    const arabic = "\u0645";
    expect(createGroupSchema.safeParse({ name: arabic.repeat(80), currency: "USD" }).success).toBe(true);
    expect(createGroupSchema.safeParse({ name: arabic.repeat(81), currency: "USD" }).success).toBe(false);

    const { result } = renderHook(() => useCreateGroup());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.setName("a".repeat(81));
    });

    await act(async () => {
      await result.current.handleSubmit(submitEvent);
    });

    expect(h.rpc).not.toHaveBeenCalled();
    expect(result.current.errors.name).toContain("80");

    // And the input stops at the same number, so the user cannot type a name the form will refuse.
    // jsdom gives import.meta.url an http scheme, so the path is resolved from the repo root.
    const page = readFileSync(
      join(process.cwd(), "app/[locale]/dashboard/groups/new/page.tsx"),
      "utf8"
    );
    // One number, two readers now: the schema and the field, and the counter still prints that same
    // constant. A literal in any of them can drift again, and the counter is where it shows - "80/100"
    // on a field that refuses the 81st key.
    //
    // There used to be a third reader, `g.name.length > GROUP_NAME_MAX_LENGTH` - the counter's warning
    // comparison. #297 removed it: it could never be true from the keyboard under a `maxLength`, and
    // the form's danger colour already means "this field is in error". The counter still reads the
    // constant, which is what this assertion is here to protect.
    // #639: the field's cap is a paste guard derived from the constant rather than the constant itself,
    // because an HTML maxlength counts UTF-16 units and the bound is code points; the counter still
    // prints the constant, and counts with `countCharacters` so it prints code points like the schema.
    expect(page).toContain("maxLength={pasteGuard(GROUP_NAME_MAX_LENGTH)}");
    // #649: the counter measures the trimmed name, like the schema's `.trim()` and the function's
    // `btrim`, so a trailing space does not read as over the limit.
    expect(page).toContain("{countCharacters(g.name.trim())}/{GROUP_NAME_MAX_LENGTH}");
    expect(page).not.toContain("maxLength={100}");
    expect(page).not.toContain("/100");
  });

  it("does not read a thrown AbortError as a server answer", async () => {
    // A DOMException carries a numeric code (20 for AbortError), and an aborted request is exactly the
    // case where the write may have committed. Treating that as a server answer would claim the group
    // was not created.
    h.rpc.mockImplementationOnce(async () => {
      throw new DOMException("The operation was aborted.", "AbortError");
    });

    const result = await submit();

    expect(h.push).not.toHaveBeenCalled();
    expect(result.current.errors.general).toBe(GROUP_OUTCOME_UNCONFIRMED);
  });

  it("treats a non-SQLSTATE error code as no server answer", async () => {
    // PostgREST-level failures carry codes like PGRST202, which are not SQLSTATEs. They usually mean
    // nothing ran, but "usually" is not proof, so the neutral message is the honest one.
    h.result = { data: null, error: { code: "PGRST202", message: "Could not find the function" } };

    const result = await submit();

    expect(result.current.errors.general).toBe(GROUP_OUTCOME_UNCONFIRMED);
  });
});
