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
