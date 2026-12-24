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
// pair in either direction. A notification whose row is gone resolves to "stale" rather than to
// buttons that would fail: the request was answered on another surface, the sender cancelled it, or
// the row predates the account and no request exists at all. The live Dev test account carries
// exactly that case, a friend request notification ten months old with no row behind it.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { PendingRequest } from "@/types/friend";

export type FriendRequestAction =
  | { kind: "respond"; requestId: string }
  | { kind: "stale" };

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

/**
 * #493 — the two events one `type` covers, read from `params.event`, which the triggers write
 * (`20261223140000_notification_params.sql`). `null` means the row cannot be resolved: either it
 * predates that migration, whose column defaults to `'{}'`, or its params are not an object.
 *
 * A row written before the migration can be EITHER event - the accepted notification existed long
 * before `params` did - so an empty object is not "the sent one" and must not be read as one.
 */
export type FriendRequestEvent = "friend_request_sent" | "friend_request_accepted";

export function friendRequestEvent(notification: { params?: unknown }): FriendRequestEvent | null {
  const params = notification.params;
  if (!params || typeof params !== "object") return null;
  const event = (params as { event?: unknown }).event;
  return event === "friend_request_sent" || event === "friend_request_accepted" ? event : null;
}

/**
 * The decision for one notification: respond with the request id, or stale when the sender has no
 * pending row.
 *
 * Precondition, and it is not enforced here: `index` must come from a pending list that has been
 * read. An index built before the refetch resolves a live request to `stale`, which prints "request
 * no longer pending" under a request the user can still answer. `friendRequestActions` guarantees
 * this today - it returns an empty map before it reads a row - and this function stopped taking the
 * `requestsLoaded` flag when it became a constant there (#535). A new direct caller has to carry
 * that precondition itself.
 */
export function friendRequestAction(
  notification: { type: string; actor_id: string | null; params?: unknown },
  index: ReadonlyMap<string, string>
): FriendRequestAction | null {
  if (notification.type !== "friend_request") return null;
  // #493 — an accepted notification is an outcome, not a request to answer, and a row with no event
  // cannot be told apart from one. Neither gets a button: the first would offer Accept and Decline
  // under a sentence saying the request was already accepted, and the second would guess.
  if (friendRequestEvent(notification) !== "friend_request_sent") return null;
  // #535 — "not loaded yet" has one owner, and it is not this function. `friendRequestActions`
  // returns an empty map before it reads a row, so the singular is only ever asked once the pending
  // list has been read. It used to take a `requestsLoaded` flag and check it here as well, which
  // read as though a caller might ask before the read, and left two guards to keep in step.
  const requestId = notification.actor_id ? index.get(notification.actor_id) : undefined;
  return requestId ? { kind: "respond", requestId } : { kind: "stale" };
}

export interface FriendRequestNotification {
  id: string;
  type: string;
  actor_id: string | null;
  /** #493: the row's `params` column, which carries `event` and the sentence's facts. */
  params?: unknown;
}

// #141 — one request can carry more than one notification. A request that was declined and then
// sent again leaves the older notification pointing at the same live row, so both cards offered
// Accept and Decline for one request. Only the newest notification per sender may answer it; any
// older one from that sender is stale, because the request it announced is the one already gone.
//
// `notifications` must be newest-first, which is the order the page queries and the order a
// realtime insert prepends in.
export function friendRequestActions(
  notifications: readonly FriendRequestNotification[],
  index: ReadonlyMap<string, string>,
  requestsLoaded: boolean
): Map<string, FriendRequestAction> {
  const actions = new Map<string, FriendRequestAction>();
  if (!requestsLoaded) return actions;

  const claimed = new Set<string>();
  for (const notification of notifications) {
    // Only friend-request rows take part in the claiming pass. The decision for every other type
    // belongs to the singular, and a notification of another type must not claim its sender: an
    // expense from the same person says nothing about whether their request can still be answered.
    if (notification.type !== "friend_request") continue;
    const sender = notification.actor_id;

    // #509 — the decision itself is the singular's, which the unit tests drive. This loop owns only
    // the part one row cannot know: whether a newer row has already spoken for this sender.
    const decision = friendRequestAction(notification, index);

    // #493 — null means "no entry": an accepted row, or one too old to carry an event. Each still
    // claims its sender, and neither is labelled stale - "request no longer pending" under a
    // sentence saying the request was accepted is the defect. This has to run before the #141 check
    // below: an accepted row whose sender a newer row already claimed would otherwise read as stale
    // and print exactly that. A pending list that has not been read never reaches here, because the
    // early return above owns that case (#535).
    if (decision === null) {
      if (sender) claimed.add(sender);
      continue;
    }

    if (sender && claimed.has(sender)) {
      actions.set(notification.id, { kind: "stale" });
      continue;
    }
    if (sender) claimed.add(sender);
    actions.set(notification.id, decision);
  }
  return actions;
}

// #141 — the decline path deleted without looking at what it matched, so a request accepted on
// another device between render and click produced "Request declined." over a card that then
// said the request was gone. The receiver can select its own rows
// (`friendships_select_involved`), so a delete with `.select()` returns the row it removed, and
// an empty result is the honest "nothing was there to decline".
export function declineSucceeded(deleted: readonly unknown[] | null | undefined): boolean {
  return Array.isArray(deleted) && deleted.length > 0;
}

// #240 — cancelling an outgoing request treated "no error" as "cancelled", because a DELETE that
// matches no row comes back with error: null. Zero rows is three different situations, and only the
// caller can tell them apart by re-reading the row it tried to delete: the row was removed (the
// delete returns it), the row is no longer pending because the other side answered it first, or the
// delete was refused and the request is still there. The message must name the one that happened.
export type CancelOutcome = "cancelled" | "no-longer-pending" | "refused";

export function cancelOutcome(
  deleted: readonly unknown[] | null | undefined,
  currentStatus: string | null | undefined
): CancelOutcome {
  if (Array.isArray(deleted) && deleted.length > 0) return "cancelled";
  // Still pending after a delete that matched nothing: the database refused the delete, so the
  // request is exactly where it was and the screen has to say the cancel failed.
  if (currentStatus === "pending") return "refused";
  return "no-longer-pending";
}

// #240 — cancelling an outgoing request, as the profile page does it.
//
// The delete is filtered to the request the button means: mine, to this person, still pending. Without
// the status filter a cancel clicked after the other side accepted deleted the friendship itself, and
// the screen then rendered "no relationship". A delete that matches no row comes back with no error,
// so the row is re-read and `cancelOutcome` names which of the three situations happened.
export async function cancelOutgoingRequest(
  supabase: SupabaseClient,
  requesterId: string,
  receiverId: string
): Promise<CancelOutcome> {
  const { data: deleted, error } = await supabase
    .from("friendships")
    .delete()
    .eq("requester_id", requesterId)
    .eq("receiver_id", receiverId)
    .eq("status", "pending")
    .select("id");

  if (error) throw error;

  if (deleted?.length) return "cancelled";

  const { data: row, error: readError } = await supabase
    .from("friendships")
    .select("status")
    .or(
      `and(requester_id.eq.${requesterId},receiver_id.eq.${receiverId}),and(requester_id.eq.${receiverId},receiver_id.eq.${requesterId})`
    )
    .maybeSingle();

  if (readError) throw readError;

  return cancelOutcome(deleted, (row as { status?: string } | null)?.status ?? null);
}

// #240 — the same read for removing a friend. Zero rows on the delete is either a friendship that
// was already gone, which is the end state the user asked for, or a refused delete that would put
// the friend back on the next reload after "Friend removed". The re-read decides which.
export type RemoveOutcome = "removed" | "already-gone" | "refused";

export function removeOutcome(
  deleted: readonly unknown[] | null | undefined,
  remainingRows: readonly unknown[] | null | undefined
): RemoveOutcome {
  if (Array.isArray(deleted) && deleted.length > 0) return "removed";
  if (Array.isArray(remainingRows) && remainingRows.length > 0) return "refused";
  return "already-gone";
}

// #141 — is this request still in the pending index? Used after a failed accept, to tell "the
// request is gone" apart from "the call failed and the request is still there to retry".
export function indexHasRequest(index: ReadonlyMap<string, string>, requestId: string): boolean {
  for (const value of index.values()) {
    if (value === requestId) return true;
  }
  return false;
}
