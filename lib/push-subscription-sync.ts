// Push subscription storage, and what happens when the browser rotates a subscription.
//
// #46 piece-2's client half. The service worker re-subscribes on `pushsubscriptionchange` and posts
// the result to any open page; before this, nothing listened, so a rotated subscription left the old
// endpoint in `push_subscriptions` and every later push went to an endpoint the browser had dropped.
//
// The browser is the source of truth here, not the message. The worker says something changed and
// names the endpoint it replaced; the row written is always the subscription the browser actually
// holds now, read back through the PushManager. A message that names a new endpoint the browser does
// not have is a stale message, not an instruction.
import { createClient } from "@/lib/supabase/client";

/** The `type` the service worker posts on `pushsubscriptionchange`. */
export const SUBSCRIPTION_CHANGED = "push-subscription-changed";

export interface SubscriptionChanged {
  /**
   * The endpoint the worker replaced, when it knows it.
   *
   * Null is expected, not a bug: a browser still running the pre-#342 worker posts a change with no
   * `previousEndpoint`, so the new row is written and the old one is never retired. `skipWaiting`
   * and `clients.claim` keep that window short, and the cost is one dead row per rotation inside it.
   */
  previousEndpoint: string | null;
}

/**
 * Read a `pushsubscriptionchange` message from the worker.
 *
 * Returns null for anything else the worker might post in future, and for a message whose fields are
 * not strings: `event.data` is whatever crossed the postMessage boundary, and treating it as trusted
 * shape is how a listener starts throwing inside an event handler nobody sees.
 */
export function readSubscriptionChanged(data: unknown): SubscriptionChanged | null {
  if (!data || typeof data !== "object") return null;
  const message = data as { type?: unknown; endpoint?: unknown; previousEndpoint?: unknown };
  if (message.type !== SUBSCRIPTION_CHANGED) return null;
  if (typeof message.endpoint !== "string" || message.endpoint.length === 0) return null;
  return {
    previousEndpoint:
      typeof message.previousEndpoint === "string" && message.previousEndpoint.length > 0
        ? message.previousEndpoint
        : null,
  };
}

/** Write the browser's current subscription to `push_subscriptions`. */
export async function storeSubscription(subscription: PushSubscription): Promise<void> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;

  const sub = subscription.toJSON();
  const { error } = await supabase.from("push_subscriptions").upsert(
    {
      user_id: user.id,
      endpoint: sub.endpoint,
      p256dh: sub.keys?.p256dh,
      auth: sub.keys?.auth,
      user_agent: typeof navigator === "undefined" ? undefined : navigator.userAgent,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,endpoint" }
  );

  if (error) throw error;
}

/**
 * Remove one endpoint's row.
 *
 * #240 — a delete that matches no row comes back with no error, so the affected rows are asked for.
 * Zero rows is either a row that was already gone, which needs nothing, or a delete the database
 * refused, in which case the server keeps pushing to an endpoint this browser has dropped. The row
 * is re-read to tell the two apart.
 */
export async function removeSubscription(endpoint: string): Promise<void> {
  if (!endpoint) throw new Error("Missing push subscription endpoint");

  const supabase = createClient();
  const { data: removed, error } = await supabase
    .from("push_subscriptions")
    .delete()
    .eq("endpoint", endpoint)
    .select("endpoint");

  if (error) throw error;
  if (removed?.length) return;

  const { data: stillThere, error: readError } = await supabase
    .from("push_subscriptions")
    .select("endpoint")
    .eq("endpoint", endpoint);

  if (readError) throw readError;
  if (stillThere?.length) {
    throw new Error("push subscription delete matched no row and the row is still there");
  }
}

export type ReconcileResult = "synced" | "cleared" | "unchanged";

/**
 * Bring the server's rows back in line with the browser after a subscription change.
 *
 * `current` is passed in rather than read here so this stays a plain function a test can drive with
 * the exact subscription it wants to assert on.
 */
export async function reconcileRotatedSubscription(
  current: PushSubscription | null,
  previousEndpoint: string | null
): Promise<ReconcileResult> {
  if (!current) {
    // The browser rotated to nothing. The old row is dead: leaving it makes the server push into a
    // void and makes the settings toggle claim a subscription that no longer exists.
    if (previousEndpoint) {
      await removeSubscription(previousEndpoint);
      return "cleared";
    }
    return "unchanged";
  }

  await storeSubscription(current);

  const endpoint = current.endpoint;
  if (previousEndpoint && previousEndpoint !== endpoint) {
    // Only the endpoint the worker named is removed. Deleting "every other row for this user" would
    // drop a second device's subscription, which is a product decision this listener is not making.
    await removeSubscription(previousEndpoint);
  }

  return "synced";
}
