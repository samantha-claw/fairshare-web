// [UI] #144: money held in another currency has to be visible on the Spending Breakdown.
//
// `get_dashboard_data()` reports each group's `net_balance` in the group's own currency and, beside
// it, `other_currency_balances: [{ currency, net_balance }]` for the buckets that cannot be summed
// into it. Nothing on the client read that field, so a legacy multi-currency account could hold a
// real balance in a second currency and the dashboard read as if there were nothing to show.
//
// Those buckets cannot be folded into the split: RFC #2 keeps sign, amount and currency together and
// never sums across currencies, and a percentage of a mixed total would be a number that means
// nothing. So they are aggregated per currency, which is a valid sum, and shown beside the chart as
// explicitly not included in it.

import type { GroupBalance } from "@/types/dashboard";

export interface CurrencyBucket {
  currency: string;
  netBalance: number;
}

export function otherCurrencyBuckets(groups: readonly GroupBalance[]): CurrencyBucket[] {
  const totals = new Map<string, number>();

  for (const group of groups) {
    for (const bucket of group.other_currency_balances ?? []) {
      const amount = Number(bucket?.net_balance);
      const currency = typeof bucket?.currency === "string" ? bucket.currency.trim().toUpperCase() : "";
      if (!currency || !Number.isFinite(amount) || amount === 0) continue;
      totals.set(currency, (totals.get(currency) ?? 0) + amount);
    }
  }

  return [...totals.entries()]
    .filter(([, amount]) => Math.abs(amount) > 0.005)
    .map(([currency, netBalance]) => ({ currency, netBalance }))
    .sort((a, b) => a.currency.localeCompare(b.currency));
}
