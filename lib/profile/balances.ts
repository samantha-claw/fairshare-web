// #36: the profile's balances come from the server, not from arithmetic in the browser.
//
// The hook used to recompute each group's net as `paidExp + paidSet - (owedExp + owedSet)` over raw
// `expenses`, `expense_splits` and `completed` settlements, in the browser, with no currency and in
// floating point. It disagreed with the group page in two visible ways: a group holding more than one
// currency was summed into one mixed number, and a group the user had left was still counted as theirs.
// `get_dashboard_data` computes the authoritative per-group number through `group_balances`, in the
// group's own currency, and this module only maps that payload into the shape the profile page renders.
//
// It is worth saying what was NOT a divergence, because #36's text suggests otherwise: `split_type`
// changes nothing, because `expense_splits.amount` is numeric NOT NULL and already holds the resolved
// share, and pending settlements are in neither number, because `group_balances` counts only completed
// ones exactly as the old filter did.
import type { ProfileGroup } from "@/types/profile";

/** One row of `get_dashboard_data()`'s `groups` array (20261212190000_group_members_soft_leave.sql). */
interface DashboardGroupRow {
  group_id?: unknown;
  group_name?: unknown;
  currency?: unknown;
  created_at?: unknown;
  net_balance?: unknown;
  other_currency_balances?: unknown;
}

function asNumber(value: unknown): number {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Map the RPC payload to the page's groups. A row without an id is dropped rather than rendered as a
 * blank card; the balance of a row the server did not compute is 0 rather than an invented number.
 *
 * `other_currency_balances` is deliberately not folded in: those are buckets in a currency other than
 * the group's, and adding them to `net_balance` would be summing across currencies, which is the rule
 * RFC #2 sets. The profile card shows the group's own-currency balance and nothing else; showing the
 * extra buckets is the profile's version of #144, not part of this change.
 */
export function readProfileGroups(rows: unknown): ProfileGroup[] {
  if (!Array.isArray(rows)) return [];

  return rows.flatMap((row: DashboardGroupRow) => {
    if (!row || typeof row.group_id !== "string" || !row.group_id) return [];
    return [
      {
        group_id: row.group_id,
        group_name: typeof row.group_name === "string" ? row.group_name : "",
        currency: typeof row.currency === "string" && row.currency ? row.currency : "USD",
        net_balance: asNumber(row.net_balance),
        created_at: typeof row.created_at === "string" ? row.created_at : "",
      },
    ];
  });
}

/**
 * The two totals the profile card shows, derived from the server's per-group balance and nothing else,
 * so they can only ever agree with the group page.
 *
 * Note what this does not do: the sum is across groups that may hold different currencies, exactly as
 * the previous code summed them. Making these per-currency is a display change for the card, not a
 * balance change, and is not part of #36.
 */
export function profileTotals(groups: ProfileGroup[]): {
  totalOwed: number;
  totalOwes: number;
  netBalance: number;
} {
  let totalOwed = 0;
  let totalOwes = 0;
  for (const group of groups) {
    if (group.net_balance > 0) totalOwed += group.net_balance;
    else if (group.net_balance < 0) totalOwes += Math.abs(group.net_balance);
  }
  return { totalOwed, totalOwes, netBalance: totalOwed - totalOwes };
}
