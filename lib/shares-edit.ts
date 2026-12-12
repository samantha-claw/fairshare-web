import { planSplit } from "@/lib/split-plan";
import { MoneyError, toMinorUnits } from "@/lib/money";

export interface SharesDraftRow {
  userId: string;
  amount: number;
  shares?: number;
}

export function savedShareWeight(value: unknown): number | undefined {
  const weight = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  return typeof weight === "number" && Number.isSafeInteger(weight) && weight >= 0 && weight <= 2147483647
    ? weight : undefined;
}

export function buildSharesDraft({ currency, amount, memberIds, weights, stored }: {
  currency: string;
  amount: string;
  memberIds: readonly string[];
  weights: ReadonlyMap<string, number>;
  stored?: { amount: string; rows: readonly SharesDraftRow[] };
}): { rows: SharesDraftRow[]; valid: boolean; saved: boolean; legacyEqualRefused?: boolean } {
  if (stored?.rows.some((row) => !Number.isFinite(row.amount) || row.amount < 0)) {
    return { rows: [], valid: false, saved: false };
  }
  if (stored?.rows.length) {
    const hasWeights = stored.rows.every((row) => row.shares !== undefined);
    const weightsUnchanged = stored.rows.every((row) => weights.get(row.userId) === row.shares) &&
      [...weights].every(([id, weight]) => weight === 0 || stored.rows.some((row) => row.userId === id));
    if (weightsUnchanged) {
      try {
        const total = toMinorUnits(amount, currency);
        if (total === toMinorUnits(stored.amount, currency) && hasWeights) {
          return { rows: [...stored.rows], valid: total > 0 && stored.rows.every((row) => (row.shares ?? 0) >= 1), saved: true };
        }
        if (!hasWeights) {
          // The server supports the old equal seed only when it reproduces every stored amount.
          const allMissing = stored.rows.every((row) => row.shares === undefined);
          const seed = allMissing && planSplit({
            splitType: "equal", amount, currency,
            participants: stored.rows.map(({ userId }) => ({ userId })),
          });
          const exact = seed && seed.ok && seed.splits.every((row) =>
            stored.rows.some((saved) => saved.userId === row.userId && saved.amount === Number(row.amount)));
          return exact
            ? { rows: stored.rows.map((row) => ({ ...row, shares: 1 })), valid: true, saved: true }
            : { rows: [...stored.rows], valid: false, saved: true };
        }
      } catch (error) {
        if (!(error instanceof MoneyError)) throw error;
      }
    }
  }

  if (stored?.rows.some((row) => row.shares === undefined && !(Number(weights.get(row.userId)) >= 1))) {
    return { rows: [...stored.rows], valid: false, saved: true };
  }

  if (stored?.rows.some((row) => !memberIds.includes(row.userId))) {
    return { rows: [...stored.rows], valid: false, saved: true };
  }

  const participants = memberIds.filter((id) => (weights.get(id) ?? 0) > 0)
    .map((userId) => ({ userId, weight: weights.get(userId) }));
  if (participants.some(({ weight }) => savedShareWeight(weight) === undefined)) {
    return { rows: [], valid: false, saved: false };
  }
  const plan = planSplit({ splitType: "shares", currency, amount, participants });
  if (!plan.ok) return { rows: [], valid: false, saved: false };
  const rows = plan.splits.map((row) => ({ userId: row.userId, amount: Number(row.amount), shares: row.shares }));
  const legacy = stored?.rows.some((row) => row.shares === undefined);
  const allOnes = rows.every((row) => row.shares === 1);
  // #129 remains a server limitation. Do not present a preview as savable when that path refuses it.
  const allOnesMatches = rows.length === stored?.rows.length && rows.every((row) =>
    stored.rows.some((saved) => saved.userId === row.userId && saved.amount === row.amount));
  return legacy && allOnes && !allOnesMatches
    ? { rows, valid: false, saved: false, legacyEqualRefused: true }
    : { rows, valid: true, saved: false };
}

/** Keep the displayed share count tied to the same draft the form will submit. */
export function summarizeShares(draft: ReturnType<typeof buildSharesDraft> | undefined, totalAmount: number) {
  if (!draft?.valid || !Number.isFinite(totalAmount) || totalAmount <= 0) return null;
  const totalShares = draft.rows.reduce((sum, row) => sum + (row.shares ?? 0), 0);
  return totalShares > 0 ? { totalShares, perShare: totalAmount / totalShares } : null;
}
