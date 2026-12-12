import { formatMoney, MoneyError, toMinorUnits } from "@/lib/money";

export interface SimplifiedTransfer {
  from_user: string;
  to_user: string;
  /** The RPC returns fixed hundredths for every currency (see #121), not native minor units. */
  amount: number;
  currency: string;
}

export function toSimplifiedTransfers(rows: unknown): SimplifiedTransfer[] {
  if (!Array.isArray(rows)) throw new MoneyError("invalid_amount", "Missing settlement plan");
  return rows.map((row: SimplifiedTransfer) => {
    const raw: unknown = row?.amount;
    const amount = typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : raw;
    if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount <= 0) {
      throw new MoneyError("invalid_amount", "Invalid transfer hundredths");
    }
    if (typeof row.from_user !== "string" || !row.from_user ||
        typeof row.to_user !== "string" || !row.to_user ||
        typeof row.currency !== "string" || !/^[A-Z]{3}$/.test(row.currency)) {
      throw new MoneyError("invalid_participants", "A transfer is missing a party or currency");
    }
    return { from_user: row.from_user, to_user: row.to_user, amount, currency: row.currency };
  });
}

function nativeMinor(transfer: SimplifiedTransfer) {
  const digits = String(transfer.amount).padStart(3, "0");
  const whole = digits.slice(0, -2);
  const fraction = digits.slice(-2).replace(/0+$/, "");
  return toMinorUnits(fraction ? `${whole}.${fraction}` : whole, transfer.currency);
}

export function formatTransfer(transfer: SimplifiedTransfer, locale: string): string | null {
  try {
    return formatMoney(nativeMinor(transfer), transfer.currency, locale);
  } catch (error) {
    if (error instanceof MoneyError) return null;
    throw error;
  }
}

// The write RPC stamps the group's currency and accepts a decimal amount, not a wire integer.
export function payableAmount(transfer: SimplifiedTransfer, groupCurrency: string): number | null {
  if (transfer.currency !== groupCurrency) return null;
  try {
    nativeMinor(transfer);
    const amount = transfer.amount / 100;
    return Number.isFinite(amount) && Math.round(amount * 100) === transfer.amount ? amount : null;
  } catch (error) {
    if (error instanceof MoneyError) return null;
    throw error;
  }
}

export function transferBuckets(rows: SimplifiedTransfer[]) {
  const buckets = new Map<string, SimplifiedTransfer[]>();
  for (const row of rows) {
    const entries = buckets.get(row.currency);
    if (entries) entries.push(row);
    else buckets.set(row.currency, [row]);
  }
  return Array.from(buckets);
}
