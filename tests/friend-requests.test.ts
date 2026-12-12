import { describe, expect, it } from "vitest";
import { friendRequestAction, indexIncomingRequests } from "../lib/friend-requests";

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

  it("falls back to the Friends page when the notification has no pending row", () => {
    const index = indexIncomingRequests([request("req-1", other)]);
    expect(friendRequestAction({ type: "friend_request", actor_id: sender }, index)).toEqual({
      kind: "open-friends",
    });
    expect(friendRequestAction({ type: "friend_request", actor_id: null }, index)).toEqual({
      kind: "open-friends",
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
