// @vitest-environment jsdom
// #240 — cancelling an outgoing friend request treated "no error" as "cancelled". PostgREST answers a
// DELETE that matches no row with error: null, so a request the other side had just accepted, or a
// delete the database refused, still showed "Request cancelled" and the row vanished from the list
// while it was still pending in the database.
//
// These tests render the real hook inside the real toast provider and assert what the user would see:
// the message on screen and whether the request is still listed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const ME = "11111111-2222-3333-4444-555555555555";
const THEM = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const REQ = "req-1";

const h = vi.hoisted(() => ({
  from: vi.fn(),
  // Every resolved chain, so a test can assert the delete asked for the rows it affected.
  calls: [] as { table: string; methods: string[] }[],
  // What the DELETE returns when it asks for its affected rows. The mock returns no body at all when
  // the write does not ask, which is what makes dropping `.select()` fail a test instead of pass one.
  cancelResult: { data: [{ id: "req-1" }], error: null } as { data: unknown; error: unknown },
  // What the re-read of the row finds once the delete matched nothing.
  rowAfter: { status: "pending" } as { status: string } | null,
  outgoingRows: [
    {
      id: "req-1",
      receiver_id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
      created_at: "2026-12-01T00:00:00Z",
      receiver_profile: { username: "bob", display_name: "Bob", avatar_url: "" },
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
  useTranslations: () => (key: string) => key,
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
      data: name === "get_my_friends" ? [] : [],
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
      // No body unless the write asks for the affected rows.
      const result = methods.includes("select") ? h.cancelResult : { data: null, error: null };
      return Promise.resolve(result).then(resolve);
    }

    if (table === "friendships" && methods.includes("maybeSingle")) {
      // The re-read of the row the delete failed to remove.
      return Promise.resolve({ data: h.rowAfter, error: null }).then(resolve);
    }

    if (table === "friendships") {
      // The outgoing-requests list.
      return Promise.resolve({ data: h.outgoingRows, error: null }).then(resolve);
    }

    return Promise.resolve({ data: [], error: null, count: 0 }).then(resolve);
  };

  return chain;
}

function FriendsSurface() {
  const friends = useFriends();

  if (friends.loading) return <p>loading</p>;

  return (
    <div>
      {friends.outgoingRequests.map((request) => (
        <button
          key={request.request_id}
          onClick={() => friends.handleCancelRequest(request.request_id)}
        >
          cancel-{request.receiver_username}
        </button>
      ))}
    </div>
  );
}

async function cancelThroughThePage() {
  render(
    <ToastProvider>
      <FriendsSurface />
    </ToastProvider>
  );

  const cancel = await screen.findByText("cancel-bob");
  fireEvent.click(cancel);
}

beforeEach(() => {
  h.from.mockReset();
  h.calls = [];
  h.cancelResult = { data: [{ id: REQ }], error: null };
  h.rowAfter = { status: "pending" };
  h.from.mockImplementation((table: string) => makeChain(table));
});

afterEach(() => {
  cleanup();
});

describe("#240 cancel an outgoing request, as the user sees it", () => {
  it("says the request was cancelled only when a row was actually deleted", async () => {
    await cancelThroughThePage();

    await waitFor(() => expect(screen.getByText("friends.requestCancelled")).toBeTruthy());
    expect(screen.queryByText("friends.cancelFailed")).toBeNull();
    expect(screen.queryByText("cancel-bob")).toBeNull();
  });

  it("says the request is no longer pending when the other side answered it first", async () => {
    // The request was accepted a moment ago, so nothing was pending and the delete matched no row.
    h.cancelResult = { data: [], error: null };
    h.rowAfter = { status: "accepted" };

    await cancelThroughThePage();

    await waitFor(() => expect(screen.getByText("requestNoLongerPending")).toBeTruthy());
    expect(screen.queryByText("friends.requestCancelled")).toBeNull();
    // Nothing is pending on this side any more, so it leaves the list.
    expect(screen.queryByText("cancel-bob")).toBeNull();
  });

  it("keeps the request listed and reports the failure when the delete was refused", async () => {
    // The row is still pending: the database refused the delete, so the request is exactly where it
    // was and saying "cancelled" would be a claim the database contradicts.
    h.cancelResult = { data: [], error: null };
    h.rowAfter = { status: "pending" };

    await cancelThroughThePage();

    await waitFor(() => expect(screen.getByText("friends.cancelFailed")).toBeTruthy());
    expect(screen.queryByText("friends.requestCancelled")).toBeNull();
    expect(screen.getByText("cancel-bob")).toBeTruthy();
  });

  it("reports the failure and keeps the row when the delete came back with an error", async () => {
    h.cancelResult = { data: null, error: { message: "permission denied for table friendships" } };

    await cancelThroughThePage();

    await waitFor(() => expect(screen.getByText("friends.cancelFailed")).toBeTruthy());
    expect(screen.queryByText("friends.requestCancelled")).toBeNull();
    expect(screen.getByText("cancel-bob")).toBeTruthy();
  });

  it("asks the delete for the rows it affected", async () => {
    // The affected rows are the only read that reports what the DELETE itself did, so the guard is
    // the delete asking for them. Without it the write reports nothing and every delete looks empty.
    await cancelThroughThePage();

    await waitFor(() => expect(screen.getByText("friends.requestCancelled")).toBeTruthy());

    const deleted = h.calls.find((call) => call.methods.includes("delete"));
    expect(deleted?.methods).toContain("select");
  });

  it.each(["en", "ar"])("has the messages it uses in the %s catalog", async (locale) => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const messages = JSON.parse(
      readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8")
    );
    expect(typeof messages.toasts.friends.cancelFailed, `${locale}: cancelFailed`).toBe("string");
    expect(typeof messages.toasts.friends.requestCancelled, `${locale}: requestCancelled`).toBe(
      "string"
    );
    expect(
      typeof messages.notifications.requestNoLongerPending,
      `${locale}: requestNoLongerPending`
    ).toBe("string");
  });
});
