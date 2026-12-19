// #240 — the notifications page's two read writes.
//
// An UPDATE that matches no rows comes back from PostgREST with `error: null`, so "no error" cannot
// tell a row that was marked read from a write that reached nothing. The old code marked local state
// on the absence of an error: the unread dot disappeared and "all caught up" could appear over rows
// the server still held unread, until the next load silently put them back.
//
// Both writes now ask for the rows they matched, and only those ids are applied to the screen. An
// empty result marks nothing.
import type { SupabaseClient } from "@supabase/supabase-js";

/** The ids an update actually matched, from the `.select("id")` result. */
export function readIds(rows: unknown): string[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .map((row) => (row as { id?: string } | null)?.id)
    .filter((id): id is string => typeof id === "string");
}

/** Mark exactly the given rows read, leaving every other row as it was. */
export function applyRead<T extends { id: string; is_read: boolean }>(
  rows: readonly T[],
  markedIds: readonly string[]
): T[] {
  if (!markedIds.length) return [...rows];
  const marked = new Set(markedIds);
  return rows.map((row) => (marked.has(row.id) ? { ...row, is_read: true } : row));
}

/** Mark one notification read. Returns the ids the server actually updated, empty when it matched none. */
export async function markNotificationRead(
  supabase: SupabaseClient,
  id: string
): Promise<string[]> {
  const { data, error } = await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("id", id)
    .select("id");

  if (error) throw error;
  return readIds(data);
}

/** Mark every unread notification of this user read, returning only the rows that were updated. */
export async function markAllNotificationsRead(
  supabase: SupabaseClient,
  userId: string
): Promise<string[]> {
  const { data, error } = await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("user_id", userId)
    .eq("is_read", false)
    .select("id");

  if (error) throw error;
  return readIds(data);
}

/**
 * Whether the ids a bulk mark returned account for everything that was unread.
 *
 * #364 — Supabase returns at most 1,000 rows for a response by default (PostgREST `db-max-rows`, a
 * server-side limit a client `.limit()` cannot raise), so the `RETURNING` set of the bulk update can
 * be a prefix of what it matched. The rows past the cap are read on the server and still unread on
 * screen, and because the count query then reads 0, the header says "all caught up" over visible
 * dots. When the returned ids do not account for the unread count the caller already holds, the
 * window has to be re-read instead of patched.
 *
 * A null count means the count query failed, so nothing proves the ids are complete and the answer
 * is the same: re-read.
 */
export function bulkReadIsComplete(markedCount: number, unreadBefore: number | null): boolean {
  if (markedCount === 0) return true; // nothing was marked, so there is nothing to reconcile
  if (unreadBefore === null) return false;
  return markedCount >= unreadBefore;
}

/**
 * The 50 newest notifications for this user, with the actor join the page renders. `rows` is null
 * when the read failed, and `error` carries the failure so the caller can log what PostgREST said
 * rather than only that something went wrong - the diagnostic the inline query used to print before
 * this was extracted.
 */
export async function fetchNotificationWindow(
  supabase: SupabaseClient,
  userId: string
): Promise<{ rows: Record<string, unknown>[] | null; error: unknown }> {
  const { data, error } = await supabase
    .from("notifications")
    .select("*, actor:actor_id(display_name, avatar_url)")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) return { rows: null, error };
  return { rows: (data ?? []) as Record<string, unknown>[], error: null };
}
