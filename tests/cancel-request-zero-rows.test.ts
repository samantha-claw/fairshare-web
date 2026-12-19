// @vitest-environment node
// #240 — the profile page's "Cancel request", and the notifications page's two read writes.
//
// Each of these used to treat "no error" as "it happened". PostgREST returns `error: null` for an
// UPDATE or DELETE that matched no rows, so the screens went on to claim a state the database did not
// have: a cancel that set the relationship to "none" over a friendship the server still held, and
// notification rows marked read on screen while the server kept them unread until the next load
// silently corrected them.
//
// The writes are driven here against a stub client that answers "no error, no rows", which is the
// response the old code could not tell apart from success.
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cancelOutgoingRequest } from "@/lib/friend-requests";
import {
  applyRead,
  markAllNotificationsRead,
  markNotificationRead,
} from "@/lib/notification-reads";

const ME = "11111111-2222-3333-4444-555555555555";
const THEM = "99999999-8888-7777-6666-555555555555";

type Stub = {
  /** Rows the delete hands back. Empty is the zero-row write this file is about. */
  deleted?: Array<{ id: string }>;
  /** The row the re-read finds, or null when there is none. */
  row?: { status?: string } | null;
  /** A failure the delete reports instead of matching rows. */
  deleteError?: { message: string } | null;
  /** A failure the re-read reports. */
  readError?: { message: string } | null;
  calls: Array<{ op: string; filters: Record<string, string> }>;
};

function stubClient(stub: Stub): SupabaseClient {
  const builder = {
    _op: "",
    _filters: {} as Record<string, string>,
    delete() {
      this._op = "delete";
      return this;
    },
    select() {
      if (!this._op) this._op = "select";
      return this;
    },
    eq(column: string, value: string) {
      this._filters[column] = value;
      return this;
    },
    or(expression: string) {
      this._filters["or"] = expression;
      return this;
    },
    maybeSingle() {
      stub.calls.push({ op: "read", filters: { ...this._filters } });
      return Promise.resolve({ data: stub.readError ? null : (stub.row ?? null), error: stub.readError ?? null });
    },
    then(resolve: (value: unknown) => unknown) {
      stub.calls.push({ op: this._op, filters: { ...this._filters } });
      if (this._op === "delete") {
        return Promise.resolve(
          stub.deleteError
            ? { data: null, error: stub.deleteError }
            : { data: stub.deleted ?? [], error: null }
        ).then(resolve);
      }
      return Promise.resolve({ data: [], error: null }).then(resolve);
    },
  };

  return {
    from: () => builder,
  } as unknown as SupabaseClient;
}

/** The same "no error, no rows" stub, for the notification writes. */
function notificationStub(updated: Array<{ id: string }>): SupabaseClient {
  const builder = {
    _op: "select",
    select() {
      return this;
    },
    update() {
      this._op = "update";
      return this;
    },
    eq() {
      return this;
    },
    then(resolve: (value: unknown) => unknown) {
      return Promise.resolve(
        this._op === "update" ? { data: updated, error: null } : { data: [], error: null }
      ).then(resolve);
    },
  };
  return { from: () => builder } as unknown as SupabaseClient;
}

describe("#240 cancelling an outgoing request asks for the rows it matched", () => {
  it("only deletes the pending request it means, not any row between the two people", async () => {
    const stub: Stub = { deleted: [{ id: "f1" }], calls: [] };

    const outcome = await cancelOutgoingRequest(stubClient(stub), ME, THEM);

    expect(outcome).toBe("cancelled");
    const [del] = stub.calls;
    expect(del.op).toBe("delete");
    // The status filter is what stops a cancel clicked after the other side accepted from deleting the
    // friendship itself.
    expect(del.filters).toMatchObject({
      requester_id: ME,
      receiver_id: THEM,
      status: "pending",
    });
  });

  it("says the request is no longer pending, rather than claiming there is no relationship", async () => {
    // The delete matched nothing and the row is gone: it was accepted or withdrawn elsewhere.
    const stub: Stub = { deleted: [], row: null, calls: [] };

    const outcome = await cancelOutgoingRequest(stubClient(stub), ME, THEM);

    expect(outcome).toBe("no-longer-pending");
    // The row was re-read, which is the only thing that can tell this apart from a refusal.
    expect(stub.calls.map((call) => call.op)).toEqual(["delete", "read"]);
    expect(stub.calls[1].filters.or).toContain("requester_id");
  });

  it("reports a refusal when the row is still pending after a delete that matched nothing", async () => {
    const stub: Stub = { deleted: [], row: { status: "pending" }, calls: [] };

    const outcome = await cancelOutgoingRequest(stubClient(stub), ME, THEM);

    expect(outcome).toBe("refused");
  });

  it("surfaces a delete the database rejects instead of reporting a cancel", async () => {
    const stub: Stub = { deleteError: { message: "permission denied" }, calls: [] };

    await expect(cancelOutgoingRequest(stubClient(stub), ME, THEM)).rejects.toMatchObject({
      message: "permission denied",
    });
  });
});

describe("#240 a read write that matched no row marks nothing read", () => {
  const rows = [
    { id: "a", is_read: false },
    { id: "b", is_read: false },
  ];

  it("mark all read: a zero-row update leaves every row unread", async () => {
    const marked = await markAllNotificationsRead(notificationStub([]), ME);

    expect(marked).toEqual([]);
    // This is the state the page renders from: nothing marked, so the unread dots stay.
    expect(applyRead(rows, marked)).toEqual(rows);
  });

  it("mark all read: marks exactly the rows the update returned", async () => {
    const marked = await markAllNotificationsRead(notificationStub([{ id: "a" }]), ME);

    expect(marked).toEqual(["a"]);
    expect(applyRead(rows, marked)).toEqual([
      { id: "a", is_read: true },
      { id: "b", is_read: false },
    ]);
  });

  it("mark one read: a zero-row update leaves that row unread", async () => {
    const marked = await markNotificationRead(notificationStub([]), "a");

    expect(marked).toEqual([]);
    expect(applyRead(rows, marked)).toEqual(rows);
  });

  it("mark one read: marks the row the update returned", async () => {
    const marked = await markNotificationRead(notificationStub([{ id: "a" }]), "a");

    expect(marked).toEqual(["a"]);
    expect(applyRead(rows, marked).filter((row) => row.is_read)).toHaveLength(1);
  });
});
