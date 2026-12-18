// #250 — the group-delete guard's refusal, as the app reads it.
//
// `guard_group_delete` (20261217220000) refuses to delete a group that still has expenses or
// settlements, so an owner cannot take other members' records with them. It says so with SQLSTATE
// `P0252`, and puts the two counts in `DETAIL` as `expenses=<n> settlements=<n>` so the app can write
// its own sentence instead of matching the database's prose. Same shape as `lib/settlement-cap.ts`
// reads for `P0092`.
//
// A group with no expenses and no settlements still deletes normally, so this only ever fires for a
// group that has something to lose.

/** The SQLSTATE `guard_group_delete` raises. */
export const GROUP_HOLDS_MONEY_CODE = "P0252";

export type GroupMoneyDetail = {
  /** How many expense rows the group still has. */
  expenses: number;
  /** How many settlement rows the group still has. */
  settlements: number;
};

const COUNT = /^\d+$/;
const MAX_COUNT = Number.MAX_SAFE_INTEGER;

/**
 * Read `expenses=<n> settlements=<n>` out of a PostgREST `details` string.
 *
 * Returns null rather than guessing: a sentence that says "1 expense" about a group with nine is worse
 * than one that gives no number, and the caller has a sentence for that case. A count too large to
 * represent exactly is treated as unreadable for the same reason.
 */
export function parseGroupMoneyDetail(
  details: string | null | undefined
): GroupMoneyDetail | null {
  if (!details) return null;

  const fields = new Map<string, string>();
  for (const part of details.split(/\s+/)) {
    const [key, ...rest] = part.split("=");
    if (!key || rest.length === 0) continue;
    fields.set(key.trim().toLowerCase(), rest.join("=").trim());
  }

  const expenses = fields.get("expenses");
  const settlements = fields.get("settlements");
  if (!expenses || !settlements) return null;
  if (!COUNT.test(expenses) || !COUNT.test(settlements)) return null;

  const parsed = { expenses: Number(expenses), settlements: Number(settlements) };
  if (parsed.expenses > MAX_COUNT || parsed.settlements > MAX_COUNT) return null;

  return parsed;
}
