import { formatMoney, MoneyError, toMinorUnits } from "@/lib/money";

export function bucketByCurrency<T extends { currency: string }>(rows: readonly T[]) {
  const buckets = new Map<string, T[]>();
  for (const row of rows) {
    const bucket = buckets.get(row.currency);
    if (bucket) bucket.push(row);
    else buckets.set(row.currency, [row]);
  }
  return Array.from(buckets);
}

// Balance rows are decimal major units, unlike the separate settlement-plan RPC.
export function formatBalanceAmount(amount: number | string, currency: string, locale: string) {
  try {
    return formatMoney(toMinorUnits(amount, currency), currency, locale);
  } catch (error) {
    if (error instanceof MoneyError) return null;
    throw error;
  }
}
