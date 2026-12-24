import { describe, expect, it } from "vitest";
import {
  declineSucceeded,
  friendRequestAction,
  friendRequestActions,
  indexHasRequest,
  indexIncomingRequests,
} from "../lib/friend-requests";

const sender = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const request = (request_id: string, sender_id: string) => ({ request_id, sender_id });

// #493: the two events one `type` covers, as `20261223140000_notification_params.sql` writes them.
const sentEvent = { event: "friend_request_sent" };
const acceptedEvent = { event: "friend_request_accepted" };
/** A row written before that migration: the column defaults to `{}`, and no event was recorded. */
const legacyParams = {};

describe("#102 friend request notifications", () => {
  it("offers Accept and Decline when the sender has a pending request", () => {
    const index = indexIncomingRequests([request("req-1", sender)]);
    expect(friendRequestAction({ type: "friend_request", params: sentEvent, actor_id: sender }, index)).toEqual({
      kind: "respond",
      requestId: "req-1",
    });
  });

  it("reports a stale notification when no pending row is left to answer", () => {
    const index = indexIncomingRequests([request("req-1", other)]);
    expect(friendRequestAction({ type: "friend_request", params: sentEvent, actor_id: sender }, index)).toEqual({
      kind: "stale",
    });
    expect(friendRequestAction({ type: "friend_request", params: sentEvent, actor_id: null }, index)).toEqual({
      kind: "stale",
    });
  });

  it("leaves every other notification type alone", () => {
    const index = indexIncomingRequests([request("req-1", sender)]);
    // #493: `friend_request_accepted` used to be in this list as if it were a type. No row carries
    // it - the accepted event is `type: "friend_request"` with `params.event`. The real types are
    // below, and the accepted event is covered in its own block.
    for (const type of ["expense", "settlement", "group", "member_added"]) {
      expect(friendRequestAction({ type, actor_id: sender, params: sentEvent }, index)).toBeNull();
    }
  });

  it("ignores malformed rows instead of indexing an empty id", () => {
    const index = indexIncomingRequests([request("", sender), request("req-2", "")]);
    expect(index.size).toBe(0);
  });
});

describe("#141 a fresh request is not stale before the pending list loads", () => {
  const index = new Map<string, string>();

  it("says nothing about a request while the pending list has not been read", () => {
    // #535: this is the plural's decision alone. The singular used to take the same flag and check
    // it again, which made the argument it received a constant - the loop only runs once the list
    // has been read. One owner, asserted where it lives.
    const row = { id: "n-1", type: "friend_request", params: sentEvent, actor_id: sender };
    expect(friendRequestActions([row], index, false).size).toBe(0);
  });

  it("still reports stale once the pending list has loaded empty", () => {
    expect(friendRequestAction({ type: "friend_request", params: sentEvent, actor_id: sender }, index)).toEqual({
      kind: "stale",
    });
  });
});

describe("#141 only the newest notification per sender answers the request", () => {
  const index = indexIncomingRequests([request("req-2", sender)]);
  const newestFirst = [
    { id: "n-2", type: "friend_request", params: sentEvent, actor_id: sender },
    { id: "n-1", type: "friend_request", params: sentEvent, actor_id: sender },
    { id: "n-3", type: "expense", actor_id: sender },
  ];

  it("gives the buttons to the newest notification only", () => {
    const actions = friendRequestActions(newestFirst, index, true);
    expect(actions.get("n-2")).toEqual({ kind: "respond", requestId: "req-2" });
    expect(actions.get("n-1")).toEqual({ kind: "stale" });
  });

  it("leaves other notification types out of the map", () => {
    const actions = friendRequestActions(newestFirst, index, true);
    expect(actions.has("n-3")).toBe(false);
  });

  it("keeps two senders independent", () => {
    const actions = friendRequestActions(
      [
        { id: "n-1", type: "friend_request", params: sentEvent, actor_id: sender },
        { id: "n-2", type: "friend_request", params: sentEvent, actor_id: other },
      ],
      index,
      true
    );
    expect(actions.get("n-1")).toEqual({ kind: "respond", requestId: "req-2" });
    expect(actions.get("n-2")).toEqual({ kind: "stale" });
  });

  it("reports stale for every notification when no row is left at all", () => {
    const actions = friendRequestActions(
      [
        { id: "n-1", type: "friend_request", params: sentEvent, actor_id: sender },
        { id: "n-2", type: "friend_request", params: sentEvent, actor_id: null },
      ],
      new Map(),
      true
    );
    expect(actions.get("n-1")).toEqual({ kind: "stale" });
    expect(actions.get("n-2")).toEqual({ kind: "stale" });
  });

  it("does not let a newer notification of another type claim its sender", () => {
    // The type guard in the claiming pass is what stops this. Without it the expense row claims the
    // sender, and the request row below it - a row the user can still answer - reads stale.
    const actions = friendRequestActions(
      [
        { id: "n-expense", type: "expense", actor_id: sender },
        { id: "n-request", type: "friend_request", params: sentEvent, actor_id: sender },
      ],
      index,
      true
    );
    expect(actions.has("n-expense")).toBe(false);
    expect(actions.get("n-request")).toEqual({ kind: "respond", requestId: "req-2" });
  });
});

describe("#141 a decline only reports success when a row was deleted", () => {
  it("treats an empty or missing result as nothing declined", () => {
    expect(declineSucceeded([])).toBe(false);
    expect(declineSucceeded(null)).toBe(false);
    expect(declineSucceeded(undefined)).toBe(false);
  });

  it("treats a returned row as declined", () => {
    expect(declineSucceeded([{ id: "req-1" }])).toBe(true);
  });
});

describe("#141 telling a gone request apart from a failed call", () => {
  const index = indexIncomingRequests([request("req-1", sender), request("req-2", other)]);

  it("finds a request that is still pending", () => {
    expect(indexHasRequest(index, "req-2")).toBe(true);
  });

  it("reports a request that is no longer pending", () => {
    expect(indexHasRequest(index, "req-9")).toBe(false);
    expect(indexHasRequest(new Map(), "req-1")).toBe(false);
  });
});

describe("#493 the actions follow params.event, because one type covers two events", () => {
  const index = indexIncomingRequests([request("req-1", sender)]);

  it("offers Accept and Decline for the sent event", () => {
    expect(friendRequestAction({ type: "friend_request", actor_id: sender, params: sentEvent }, index)).toEqual({
      kind: "respond",
      requestId: "req-1",
    });
  });

  it("offers nothing on an accepted notification, even when that person has a live request", () => {
    // The measured defect: the accepter sent a NEW request after accepting the first one, so the
    // index has a row for them and the card put live Accept and Decline under "accepted your friend
    // request". The buttons act on a request the notification is not about.
    expect(
      friendRequestAction({ type: "friend_request", actor_id: sender, params: acceptedEvent }, index)
    ).toBeNull();
  });

  it("does not report an accepted notification as stale either", () => {
    // The other half of the same defect: with nothing pending it rendered "request no longer
    // pending" under a heading saying the request was accepted.
    expect(
      friendRequestAction({ type: "friend_request", actor_id: sender, params: acceptedEvent }, new Map())
    ).toBeNull();
  });

  it("offers nothing on a row written before params existed, because it can be either event", () => {
    // The accepted notification predates the params column, so `{}` is not "the sent one".
    expect(friendRequestAction({ type: "friend_request", actor_id: sender, params: legacyParams }, index)).toBeNull();
    expect(friendRequestAction({ type: "friend_request", actor_id: sender, params: null }, index)).toBeNull();
    expect(friendRequestAction({ type: "friend_request", actor_id: sender }, index)).toBeNull();
  });

  it("gives an accepted row no entry of its own but still claims its sender", () => {
    const actions = friendRequestActions(
      [
        { id: "n-2", type: "friend_request", actor_id: sender, params: acceptedEvent },
        { id: "n-1", type: "friend_request", actor_id: sender, params: sentEvent },
      ],
      index,
      true
    );
    // The older "sent" row must not offer buttons for a request the newer row already answered.
    expect(actions.has("n-2")).toBe(false);
    expect(actions.get("n-1")).toEqual({ kind: "stale" });
  });

  it("keeps the buttons on a sent row that is newer than an accepted one", () => {
    const actions = friendRequestActions(
      [
        { id: "n-2", type: "friend_request", actor_id: sender, params: sentEvent },
        { id: "n-1", type: "friend_request", actor_id: sender, params: acceptedEvent },
      ],
      index,
      true
    );
    expect(actions.get("n-2")).toEqual({ kind: "respond", requestId: "req-1" });
    expect(actions.has("n-1")).toBe(false);
  });
});
