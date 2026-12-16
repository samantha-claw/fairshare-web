/**
 * #112 slice 2: the analysis screen's money arithmetic, in integer minor units.
 *
 * Every stored amount is a `numeric(12,2)` read into a JS number, so adding them in floating point
 * is the thing RFC #1 forbids: 0.1 + 0.2 is 0.30000000000000004, and the formatter then had to
 * round a value that was already wrong. These helpers convert each row once, sum integers, and
 * hand the formatter an exact minor amount.
 */
import { MoneyError, toMinorUnits } from "@/lib/money";

/**
 * One stored amount in minor units, or null when it cannot be read exactly.
 *
 * Null rather than a throw, because one bad row must not take out the screen; and null rather than
 * a silent 0, because a row carrying more decimal places than the currency holds is a data problem
 * that should show up as a skipped row rather than quietly shrink a total.
 */
export function readMinor(
  amount: number | string | null | undefined,
  currency: string
): number | null {
  if (amount === null || amount === undefined) return null;
  try {
    return toMinorUnits(amount, currency);
  } catch (error) {
    if (error instanceof MoneyError) return null;
    throw error;
  }
}

export type MinorSum = {
  /** The exact sum of the rows that could be read. */
  totalMinor: number;
  /** How many rows the sum is made of, which is what an average has to divide by. */
  readable: number;
  /** How many rows were left out because they could not be read exactly. */
  skipped: number;
};

/** Sum a list of stored amounts exactly, counting the rows it had to skip. */
export function sumMinorAmounts(
  amounts: readonly (number | string | null | undefined)[],
  currency: string
): MinorSum {
  let totalMinor = 0;
  let readable = 0;
  let skipped = 0;
  for (const amount of amounts) {
    const minor = readMinor(amount, currency);
    if (minor === null) {
      skipped += 1;
    } else {
      totalMinor += minor;
      readable += 1;
    }
  }
  return { totalMinor, readable, skipped };
}

/**
 * A display-only average in minor units.
 *
 * An average of exact minor units is usually not itself an exact minor amount, so it is rounded
 * once here and the result is only ever formatted. It is never added to another amount or stored:
 * anything that has to divide money for real uses `allocateEqually`, which keeps the remainder.
 */
export function averageMinor(totalMinor: number, count: number): number {
  if (!Number.isFinite(count) || count <= 0) return 0;
  return Math.round(totalMinor / count);
}

/**
 * Per-key sums in minor units: by category, by payer, by day, by hour.
 *
 * A row that cannot be read exactly is left out of its key's total, and this does not report how
 * many. The total on the screen carries that count; it is said here so the next reader does not
 * assume the charts are complete when the total has already warned that they are not.
 */
export function sumByKey<Row extends { amount: number | string }, Key>(
  rows: readonly Row[],
  keyOf: (row: Row) => Key,
  currency: string
): Map<Key, number> {
  const totals = new Map<Key, number>();
  for (const row of rows) {
    const minor = readMinor(row.amount, currency);
    if (minor === null) continue;
    const key = keyOf(row);
    totals.set(key, (totals.get(key) ?? 0) + minor);
  }
  return totals;
}
