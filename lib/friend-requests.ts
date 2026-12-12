// [UI] #102: an incoming friend request has to be answerable where the user sees it.
//
// The Friends page and the sender's profile already render Accept and Decline from
// `get_incoming_friend_requests` and the friendship row. The notification that announced the
// request did not: it was three paragraphs and a "Mark as read" button, and the request id is not
// in the notification payload at all. So the card resolves the pending request from the sender id
// and answers it in place.
//
// Matching is by sender id because `actor_id` is the only link the notification carries. Two live
// requests from one sender cannot exist: `send_friend_request` refuses a second row for the same
// pair in either direction. A notification whose row is gone (accepted elsewhere, declined on
// another device, or simply older than the row) resolves to no request, and the card falls back to
// a link to the Friends page rather than showing buttons that would fail.

import type { PendingRequest } from "@/types/friend";

export type FriendRequestAction =
  | { kind: "respond"; requestId: string }
  | { kind: "open-friends" };

export function indexIncomingRequests(
  requests: readonly Pick<PendingRequest, "request_id" | "sender_id">[]
): Map<string, string> {
  const index = new Map<string, string>();
  for (const request of requests) {
    if (request.sender_id && request.request_id) {
      index.set(request.sender_id, request.request_id);
    }
  }
  return index;
}

export function friendRequestAction(
  notification: { type: string; actor_id: string | null },
  index: ReadonlyMap<string, string>
): FriendRequestAction | null {
  if (notification.type !== "friend_request") return null;
  const requestId = notification.actor_id ? index.get(notification.actor_id) : undefined;
  return requestId ? { kind: "respond", requestId } : { kind: "open-friends" };
}
