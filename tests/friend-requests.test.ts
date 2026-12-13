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

describe("#102 friend request notifications", () => {
  it("offers Accept and Decline when the sender has a pending request", () => {
    const index = indexIncomingRequests([request("req-1", sender)]);
    expect(friendRequestAction({ type: "friend_request", actor_id: sender }, index)).toEqual({
      kind: "respond",
      requestId: "req-1",
    });
  });

  it("reports a stale notification when no pending row is left to answer", () => {
    const index = indexIncomingRequests([request("req-1", other)]);
    expect(friendRequestAction({ type: "friend_request", actor_id: sender }, index)).toEqual({
      kind: "stale",
    });
    expect(friendRequestAction({ type: "friend_request", actor_id: null }, index)).toEqual({
      kind: "stale",
    });
  });

  it("leaves every other notification type alone", () => {
    const index = indexIncomingRequests([request("req-1", sender)]);
    for (const type of ["expense", "settlement", "group", "friend_request_accepted"]) {
      expect(friendRequestAction({ type, actor_id: sender }, index)).toBeNull();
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
    expect(friendRequestAction({ type: "friend_request", actor_id: sender }, index, false)).toBeNull();
    expect(friendRequestActions([], index, false).size).toBe(0);
  });

  it("still reports stale once the pending list has loaded empty", () => {
    expect(friendRequestAction({ type: "friend_request", actor_id: sender }, index, true)).toEqual({
      kind: "stale",
    });
  });
});

describe("#141 only the newest notification per sender answers the request", () => {
  const index = indexIncomingRequests([request("req-2", sender)]);
  const newestFirst = [
    { id: "n-2", type: "friend_request", actor_id: sender },
    { id: "n-1", type: "friend_request", actor_id: sender },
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
        { id: "n-1", type: "friend_request", actor_id: sender },
        { id: "n-2", type: "friend_request", actor_id: other },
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
        { id: "n-1", type: "friend_request", actor_id: sender },
        { id: "n-2", type: "friend_request", actor_id: null },
      ],
      new Map(),
      true
    );
    expect(actions.get("n-1")).toEqual({ kind: "stale" });
    expect(actions.get("n-2")).toEqual({ kind: "stale" });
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
