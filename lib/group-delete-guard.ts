// #250 — the group-delete guard's refusal, as the app reads it.
//
// `guard_group_delete` (20261217220000) refuses to delete a group that still has expenses or
// settlements, so an owner cannot take other members' records with them. It says so with SQLSTATE
// `P0252`, and puts the two counts in `DETAIL` as `expenses=<n> settlements=<n>` so the app can write
// its own sentence instead of matching the database's prose. Same shape as `lib/settlement-cap.ts`
// reads for `P0092`.
//
// #477 added a second refusal to the same trigger, and it is the one that used to be a dead end: a
// group holding a settlement that was approved or rejected can never be deleted, because the sender
// can no longer cancel it and no policy allows removing it. That case is `P0254`, and its `DETAIL`
// carries three counts - `settled_settlements=<n> expenses=<n> settlements=<n>`. The route out is
// `archive_group()`, not deletion, which is why the app has to tell the two apart rather than printing
// one "cannot delete" sentence for both.
//
// A group with no expenses and no settlements still deletes normally, so these only ever fire for a
// group that has something to lose.

/** The SQLSTATE `guard_group_delete` raises when the group still holds money it can be emptied of. */
export const GROUP_HOLDS_MONEY_CODE = "P0252";

/** The SQLSTATE `guard_group_delete` raises when the group has settled money and cannot be deleted. */
export const GROUP_SETTLED_MONEY_CODE = "P0254";

export type GroupMoneyDetail = {
  /** How many expense rows the group still has. */
  expenses: number;
  /** How many settlement rows the group still has. */
  settlements: number;
};

export type GroupSettledDetail = GroupMoneyDetail & {
  /** How many settlements on this group are already `completed` or `rejected`. */
  settledSettlements: number;
};

const COUNT = /^\d+$/;
const MAX_COUNT = Number.MAX_SAFE_INTEGER;

/**
 * Split a PostgREST `details` string into its `key=value` fields, lowercased keys.
 *
 * Values keep any `=` they contain, so a value that is itself a sentence cannot shift the fields after
 * it. Shared by both parsers below because the two `DETAIL` shapes are the same format with a
 * different set of keys.
 */
function readFields(details: string | null | undefined): Map<string, string> {
  const fields = new Map<string, string>();
  if (!details) return fields;

  for (const part of details.split(/\s+/)) {
    const [key, ...rest] = part.split("=");
    if (!key || rest.length === 0) continue;
    fields.set(key.trim().toLowerCase(), rest.join("=").trim());
  }

  return fields;
}

/**
 * Read a count out of the parsed fields.
 *
 * Returns null rather than guessing: a sentence that says "1 expense" about a group with nine is worse
 * than one that gives no number, and the caller has a sentence for that case. A count too large to
 * represent exactly is treated as unreadable for the same reason.
 */
function readCount(fields: Map<string, string>, key: string): number | null {
  const raw = fields.get(key);
  if (!raw || !COUNT.test(raw)) return null;

  const parsed = Number(raw);
  return parsed > MAX_COUNT ? null : parsed;
}

/**
 * Read `expenses=<n> settlements=<n>` out of a `P0252` `details` string.
 */
export function parseGroupMoneyDetail(
  details: string | null | undefined
): GroupMoneyDetail | null {
  const fields = readFields(details);

  const expenses = readCount(fields, "expenses");
  const settlements = readCount(fields, "settlements");
  if (expenses === null || settlements === null) return null;

  return { expenses, settlements };
}

/**
 * Read `settled_settlements=<n> expenses=<n> settlements=<n>` out of a `P0254` `details` string.
 *
 * All three counts are required. The `P0252` shape carries only two of them, so feeding one to this
 * parser gives null - which is the behaviour the callers want: the two refusals are told apart by
 * SQLSTATE first, and a detail that does not match the code it arrived with is treated as unreadable
 * rather than half-read.
 */
export function parseGroupSettledDetail(
  details: string | null | undefined
): GroupSettledDetail | null {
  const fields = readFields(details);

  const settledSettlements = readCount(fields, "settled_settlements");
  const expenses = readCount(fields, "expenses");
  const settlements = readCount(fields, "settlements");
  if (settledSettlements === null || expenses === null || settlements === null) return null;

  return { settledSettlements, expenses, settlements };
}
