// ==========================================
// 📦 IMPORTS
// ==========================================
import { formatStoredAmount } from "@/lib/money";

// ==========================================
// 🧩 TYPES
// ==========================================

/**
 * One row of the activity feed, as `activity_feed(...)` returns it.
 *
 * A settlement collapses to one row - the RPC groups on
 * `coalesce(metadata->>'settlement_id', id::text)` and returns the **anchor** step, the latest one,
 * so `id` and `created_at` here are the anchor's and not the settlement's first step. The cursor is
 * `(created_at, id)` for exactly that reason: both halves come from the same `activity_log` row, so
 * the tiebreak compares two activity ids rather than a settlement id against an activity id.
 */
export interface ActivityFeedRow {
  id: string;
  action: string;
  created_at: string;
  group_id: string;
  group_name: string | null;
  metadata: Record<string, unknown> | null;
  settlement_id: string | null;
}

/** What the filter strip offers. `group` is the membership and group-edit events, per LEAD's ruling. */
export type ActivityFilter = "all" | "expenses" | "settlements" | "group";

/** The four sets, spelled out once so the strip, the query and the tests cannot drift apart. */
export const FILTER_ACTIONS: Record<Exclude<ActivityFilter, "all">, readonly string[]> = {
  expenses: ["expense_added", "expense_deleted"],
  settlements: [
    "settlement_recorded",
    "settlement_initiated",
    "settlement_approved",
    "settlement_rejected",
    "settlement_deleted",
  ],
  group: [
    "member_added",
    "member_removed",
    "group_created",
    "group_updated",
    "ownership_transferred",
  ],
};

export function matchesFilter(row: ActivityFeedRow, filter: ActivityFilter): boolean {
  if (filter === "all") return true;
  return FILTER_ACTIONS[filter].includes(row.action);
}

// ==========================================
// ⚙️ LOGIC
// ==========================================

/**
 * The reader's own day, not UTC.
 *
 * `created_at` is a `timestamptz`, and grouping it in UTC would file a 01:00 Cairo row under the
 * previous day's header. Every timestamp on this page is turned into something a person reads in
 * exactly two places - this function and `relativeTime` below - and they must agree, so the zone is
 * resolved once here and used by both.
 */
export function localDayKey(timestamp: string, timeZone: string): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "invalid";
  // `en-CA` yields YYYY-MM-DD, which sorts and compares as a plain string and is not locale-dependent.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** Today and yesterday, computed in the reader's zone so the labels match the keys. */
export function dayLabel(
  dayKey: string,
  now: Date,
  timeZone: string,
  labels: { today: string; yesterday: string }
): string | null {
  const today = localDayKey(now.toISOString(), timeZone);
  if (dayKey === today) return labels.today;
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  if (dayKey === localDayKey(yesterday.toISOString(), timeZone)) return labels.yesterday;
  return null;
}

/**
 * Rows in feed order, with a day key on each, so the page can render a header when the key changes.
 *
 * The key is computed from the timestamp the row **displays** - the anchor step's for a collapsed
 * settlement - because a header that disagrees with the row's own "2h ago" is worse than either
 * error alone.
 *
 * A day that straddles a page boundary appends without repeating its header: the page keeps the last
 * rendered key across appended pages rather than resetting per page.
 */
export function withDayKeys(
  rows: ActivityFeedRow[],
  timeZone: string
): Array<ActivityFeedRow & { dayKey: string }> {
  return rows.map((row) => ({ ...row, dayKey: localDayKey(row.created_at, timeZone) }));
}

/**
 * The sentence under a row's title, built from what the row actually carries.
 *
 * Nothing here reads a currency from the group: a history row is formatted from its own metadata or
 * not at all. Until #665 is applied on Dev, `metadata.currency` is absent on settlement rows, and the
 * amount is then left off rather than filled in from the group's current currency - a join would
 * relabel history the moment a group's currency changes, and a wrong figure on a history row is
 * worse than a missing one.
 */
export function rowAmount(
  row: ActivityFeedRow,
  locale: string
): string | null {
  const currency = typeof row.metadata?.currency === "string" ? row.metadata.currency : null;
  const amount = row.metadata?.amount;
  if (!currency) return null;
  if (typeof amount !== "number" && typeof amount !== "string") return null;
  const formatted = formatStoredAmount(amount, currency, locale);
  return formatted === "\u2014" ? null : formatted;
}

/** A metadata field, or null when it is missing, empty or not a string. */
export function field(metadata: Record<string, unknown> | null, key: string): string | null {
  const value = metadata?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * The relative time, in the same zone the day headers use.
 *
 * Western digits in both locales (LEAD's ruling on #181 Option A), so the numbers here are formatted
 * with `en-US` and the words come from the catalogue.
 */
export function relativeTime(
  timestamp: string,
  now: Date,
  t: (key: string, values?: Record<string, number>) => string
): string {
  const then = new Date(timestamp);
  if (Number.isNaN(then.getTime())) return "";
  const minutes = Math.floor((now.getTime() - then.getTime()) / 60000);
  if (minutes < 1) return t("justNow");
  if (minutes < 60) return t("minutesAgo", { minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("hoursAgo", { hours });
  const days = Math.floor(hours / 24);
  if (days < 7) return t("daysAgo", { days });
  return new Intl.DateTimeFormat("en-GB", { month: "short", day: "numeric" }).format(then);
}

/** One page of `activity_feed`, after its envelope has been checked. */
export interface ActivityFeedPage {
  as_of: string | null;
  rows: ActivityFeedRow[];
}

/**
 * DB's `activity_feed` returns `jsonb` - `{ as_of, rows }` - and this checks that shape rather than
 * casting to it.
 *
 * The failure it exists for: a `RETURNS TABLE` function arrives from `supabase.rpc()` as an **array**,
 * and `array.rows` is `undefined`. Cast, and the page renders its empty state on a broken response -
 * no error, no rows, a screenshot that looks like a correct page with nothing in it. So an array
 * throws, a payload with no `rows` throws, and both land in the hook's `failed` path where the page
 * says so out loud.
 */
export function parseFeedPage(data: unknown): ActivityFeedPage {
  if (Array.isArray(data)) {
    throw new Error(
      "activity_feed returned an array; it must return the { as_of, rows } jsonb envelope"
    );
  }
  if (typeof data !== "object" || data === null) {
    throw new Error("activity_feed returned no envelope");
  }
  const { as_of, rows } = data as { as_of?: unknown; rows?: unknown };
  if (!Array.isArray(rows)) {
    throw new Error("activity_feed envelope has no rows array");
  }
  return {
    as_of: typeof as_of === "string" ? as_of : null,
    rows: rows as ActivityFeedRow[],
  };
}
