// @vitest-environment jsdom
// #240 — removing a friend treated "no error" as "removed". PostgREST answers a DELETE that matches
// no row with error: null, so a refused delete still said "Friend removed" and the friendship came
// back on the next reload.
//
// These tests render the real hook inside the real toast provider and assert what the user would
// see: the message on screen and whether the friend is still listed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const ME = "11111111-2222-3333-4444-555555555555";
const THEM = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

const h = vi.hoisted(() => ({
  from: vi.fn(),
  // Every resolved chain, so a test can assert the delete asked for the rows it affected.
  calls: [] as { table: string; methods: string[] }[],
  // What the DELETE returns when it asks for its affected rows. Without `.select()` the mock answers
  // with no body at all, so removing the guard fails a test rather than passing one.
  removeResult: { data: [{ id: "f-1" }], error: null } as { data: unknown; error: unknown },
  // What the re-read finds when the delete matched nothing.
  remaining: [] as unknown[],
  friends: [
    {
      friend_id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
      friend_username: "bob",
      friend_display_name: "Bob",
      friend_avatar_url: "",
    },
  ] as unknown[],
}));

vi.mock("next/navigation", () => {
  const router = { replace: () => {}, push: () => {}, back: () => {}, refresh: () => {} };
  return { useRouter: () => router };
});
vi.mock("@/i18n/navigation", () => {
  const router = { replace: () => {}, push: () => {}, back: () => {}, refresh: () => {} };
  return { useRouter: () => router, usePathname: () => "/dashboard/friends", Link: "a" };
});

// Every t() returns its key, so the assertions name the exact key the screen asked for. The words
// themselves are checked against both catalogs at the bottom of the file.
vi.mock("next-intl", () => ({
  // Values are appended when a message takes them, so an assertion can see what was interpolated -
  // the remove confirm names the account (#438) and that name has to reach the sentence.
  useTranslations: () => (key: string, values?: Record<string, string>) =>
    values ? `${key}:${Object.values(values).join(",")}` : key,
  useLocale: () => "en",
}));

vi.mock("@/lib/supabase/client", () => {
  const channel = {
    on: () => channel,
    subscribe: () => channel,
  };
  const client = {
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: "11111111-2222-3333-4444-555555555555" } } },
        error: null,
      }),
    },
    channel: () => channel,
    removeChannel: () => {},
    rpc: async (name: string) => ({
      data: name === "get_my_friends" ? h.friends : [],
      error: null,
    }),
    from: h.from,
  };
  return { createClient: () => client };
});

import { ToastProvider } from "@/providers/toast-provider";
import { useFriends } from "@/hooks/use-friends";

type Call = { method: string; args: unknown[] };

function makeChain(table: string) {
  const calls: Call[] = [];
  const chain: Record<string, unknown> = {};

  for (const method of [
    "select",
    "eq",
    "or",
    "in",
    "update",
    "delete",
    "insert",
    "upsert",
    "single",
    "maybeSingle",
  ]) {
    chain[method] = (...args: unknown[]) => {
      calls.push({ method, args });
      return chain;
    };
  }

  (chain as { then?: unknown }).then = (resolve: (value: unknown) => unknown) => {
    const methods = calls.map((c) => c.method);
    h.calls.push({ table, methods });

    if (table === "friendships" && methods.includes("delete")) {
      const result = methods.includes("select") ? h.removeResult : { data: null, error: null };
      return Promise.resolve(result).then(resolve);
    }

    if (table === "friendships" && methods.includes("or")) {
      // The re-read that asks whether an accepted friendship survived the delete.
      return Promise.resolve({ data: h.remaining, error: null }).then(resolve);
    }

    // The outgoing-requests list, which is the only other plain select on this table.
    return Promise.resolve({ data: [], error: null }).then(resolve);
  };

  return chain;
}

function FriendsSurface() {
  const friends = useFriends();

  if (friends.loading) return <p>loading</p>;

  return (
    <div>
      {friends.friends.map((friend) => (
        <button key={friend.friend_id} onClick={() => friends.handleRemoveFriend(friend)}>
          remove-{friend.friend_username}
        </button>
      ))}
    </div>
  );
}

async function removeThroughThePage() {
  render(
    <ToastProvider>
      <FriendsSurface />
    </ToastProvider>
  );

  fireEvent.click(await screen.findByText("remove-bob"));
  // The hook asks for confirmation first; the label comes from the confirm catalog.
  fireEvent.click(await screen.findByText("remove"));
}

beforeEach(() => {
  h.from.mockReset();
  h.calls = [];
  h.removeResult = { data: [{ id: "f-1" }], error: null };
  h.remaining = [];
  h.from.mockImplementation((table: string) => makeChain(table));
});

afterEach(() => {
  cleanup();
});

// #497: the handle is isolated as an LTR run so the `@` stays with it inside an Arabic sentence
// (U+2066 / U+2069). The characters are invisible, so they belong in the expected string: a confirm
// that named the handle without them is the one the deployment rendered as "etuw@".
const ISOLATED_BOB = "\u2066@bob\u2069";

describe("#438 the confirm names the account", () => {
  it("puts the handle in the confirmation, not just 'this friend'", async () => {
    // Two connections can share a display name, and this is the only place the user sees what the
    // destructive button is about to remove.
    render(
      <ToastProvider>
        <FriendsSurface />
      </ToastProvider>
    );

    fireEvent.click(await screen.findByText("remove-bob"));

    await waitFor(() =>
      expect(screen.getByText(`friends.removeConfirmTitle:${ISOLATED_BOB}`)).toBeTruthy()
    );
  });

  it("still names the handle when the friend has no display name", async () => {
    // The display name is what the card falls back on; the handle is what the confirm uses, so a
    // connection with no display name is still identified.
    h.friends = [
      {
        friend_id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
        friend_username: "bob",
        friend_display_name: "",
        friend_avatar_url: "",
      },
    ];

    render(
      <ToastProvider>
        <FriendsSurface />
      </ToastProvider>
    );

    fireEvent.click(await screen.findByText("remove-bob"));

    await waitFor(() =>
      expect(screen.getByText(`friends.removeConfirmTitle:${ISOLATED_BOB}`)).toBeTruthy()
    );
  });
});

describe("#240 remove a friend, as the user sees it", () => {
  it("says the friend was removed when a row was actually deleted", async () => {
    await removeThroughThePage();

    await waitFor(() => expect(screen.getByText("friends.removed")).toBeTruthy());
    expect(screen.queryByText("friends.removeFailed")).toBeNull();
    expect(screen.queryByText("remove-bob")).toBeNull();
  });

  it("keeps the friend listed and reports the failure when the delete was refused", async () => {
    // Zero rows deleted and the friendship is still there: the database refused the delete, so the
    // friend must stay on the page rather than disappear and come back on the next reload.
    h.removeResult = { data: [], error: null };
    h.remaining = [{ id: "f-1" }];

    await removeThroughThePage();

    await waitFor(() => expect(screen.getByText("friends.removeFailed")).toBeTruthy());
    expect(screen.queryByText("friends.removed")).toBeNull();
    expect(screen.getByText("remove-bob")).toBeTruthy();
  });

  it("reports the friend as removed when the row was already gone", async () => {
    // The other side removed the friendship a moment ago: nothing to delete, and the end state the
    // user asked for already holds.
    h.removeResult = { data: [], error: null };
    h.remaining = [];

    await removeThroughThePage();

    await waitFor(() => expect(screen.getByText("friends.removed")).toBeTruthy());
    expect(screen.queryByText("friends.removeFailed")).toBeNull();
    expect(screen.queryByText("remove-bob")).toBeNull();
  });

  it("reports the failure and keeps the friend when the delete came back with an error", async () => {
    h.removeResult = { data: null, error: { message: "permission denied for table friendships" } };

    await removeThroughThePage();

    await waitFor(() => expect(screen.getByText("friends.removeFailed")).toBeTruthy());
    expect(screen.queryByText("friends.removed")).toBeNull();
    expect(screen.getByText("remove-bob")).toBeTruthy();
  });

  it("asks the delete for the rows it affected", async () => {
    // The affected rows are the only read that reports what the DELETE itself did, so the guard is
    // the delete asking for them. Without it the write reports nothing and every delete looks empty.
    await removeThroughThePage();

    await waitFor(() => expect(screen.getByText("friends.removed")).toBeTruthy());

    const deleted = h.calls.find((call) => call.methods.includes("delete"));
    expect(deleted?.methods).toContain("select");
  });

  it.each(["en", "ar"])("has the messages it uses in the %s catalog", async (locale) => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const messages = JSON.parse(
      readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8")
    );
    expect(typeof messages.toasts.friends.removed, `${locale}: removed`).toBe("string");
    expect(typeof messages.toasts.friends.removeFailed, `${locale}: removeFailed`).toBe("string");
  });
});
