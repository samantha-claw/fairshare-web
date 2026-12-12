// [API] Stage 2B Step 5 / #35: one place that turns a form submission into the split to store.
//
// The server action is the only caller. It hands the raw form values in and gets back either the
// exact splits to send to the RPC or a refusal with a code the UI can translate. Nothing here talks
// to the database, reads a cookie or knows about React, so the rule that decides who owes what can
// be tested without either.
//
// Why it exists rather than the form computing amounts: the browser's preview and the server's
// write used to be two different implementations of the same arithmetic, and #35 is the cent that
// fell between them. Here the preview and the write call the same function, and the RPC refuses
// anything that does not sum exactly, so a client cannot commit a split the server would not have
// computed.

import {
  allocateByPercentages,
  allocateByShares,
  allocateEqually,
  MoneyError,
  fromMinorUnits,
  percentToBasisPoints,
  sumMinor,
  toMinorUnits,
} from "@/lib/money";

/**
 * "custom" is the older name for an exact split and is still what the form and the RPC call it, so it
 * is accepted here and planned as exact rather than making every caller translate.
 */
export type SplitKind = "equal" | "exact" | "custom" | "percentage" | "shares";

/** The row being edited, as stored, for the untouched-save comparison. */
export interface StoredExpense {
  amountMinor: number;
  splitType: SplitKind;
  splits: { userId: string; amountMinor: number }[];
}

export type SplitPlanErrorCode =
  | "invalid_amount"
  | "invalid_split"
  | "empty_participants"
  | "exact_total_mismatch"
  | "percentage_total"
  | "invalid_weight";

export interface PlannedSplit {
  userId: string;
  amountMinor: number;
  /** The exact decimal the RPC stores, with the currency's own precision. */
  amount: string;
  /** Set only for a shares split. */
  shares?: number;
  /** Set only for a percentage split, as an exact two-decimal string. */
  percentage?: string;
}

export interface SplitPlanInput {
  currency: string;
  /** The amount exactly as typed. Normalising it is this module's job, not the form's. */
  amount: string;
  splitType: SplitKind;
  /** Participant ids, in the order the form lists them. Weights are read per split type. */
  participants: { userId: string; weight?: number }[];
  /** Only for an exact split: what the form says each person owes. */
  exactAmounts?: { userId: string; amount: string }[];
}

export type SplitPlanResult =
  | { ok: true; totalMinor: number; splits: PlannedSplit[] }
  | { ok: false; code: SplitPlanErrorCode; message: string };

function fail(code: SplitPlanErrorCode, message: string): SplitPlanResult {
  return { ok: false, code, message };
}

/** Basis points as the two-decimal percentage string the RPC stores, by integer arithmetic. */
function basisPointsToPercentage(basisPoints: number): string {
  const whole = Math.floor(basisPoints / 100);
  const fraction = String(basisPoints % 100).padStart(2, "0");
  return `${whole}.${fraction}`;
}

export function planSplit(input: SplitPlanInput): SplitPlanResult {
  let totalMinor: number;
  try {
    totalMinor = toMinorUnits(input.amount, input.currency);
  } catch (error) {
    if (error instanceof MoneyError) {
      return fail("invalid_amount", error.message);
    }
    throw error;
  }

  if (totalMinor <= 0) {
    return fail("invalid_amount", "The amount must be greater than zero.");
  }

  const userIds = input.participants.map((participant) => participant.userId);
  if (userIds.length === 0) {
    return fail("empty_participants", "Choose at least one person to split with.");
  }

  try {
    switch (input.splitType === "custom" ? "exact" : input.splitType) {
      case "equal": {
        const shares = allocateEqually(totalMinor, userIds);
        return {
          ok: true,
          totalMinor,
          splits: shares.map((share) => ({
            userId: share.userId,
            amountMinor: share.amountMinor,
            amount: fromMinorUnits(share.amountMinor, input.currency),
          })),
        };
      }

      case "shares": {
        const shares = allocateByShares(
          totalMinor,
          input.participants.map((participant) => ({
            userId: participant.userId,
            shares: participant.weight ?? 0,
          }))
        );

        return {
          ok: true,
          totalMinor,
          splits: shares.map((share, index) => ({
            userId: share.userId,
            amountMinor: share.amountMinor,
            amount: fromMinorUnits(share.amountMinor, input.currency),
            shares: input.participants[index].weight ?? 0,
          })),
        };
      }

      case "percentage": {
        const basisPoints = input.participants.map((participant) => {
          if (participant.weight === undefined) {
            throw new MoneyError("invalid_percentage", "A percentage split needs a percentage per person");
          }
          // The form may hand a typed percentage straight through; normalise it once here so a
          // "33.3" and a "33.30" cannot be treated differently.
          return percentToBasisPoints(participant.weight);
        });

        const shares = allocateByPercentages(
          totalMinor,
          input.participants.map((participant, index) => ({
            userId: participant.userId,
            basisPoints: basisPoints[index],
          }))
        );

        return {
          ok: true,
          totalMinor,
          splits: shares.map((share, index) => ({
            userId: share.userId,
            amountMinor: share.amountMinor,
            amount: fromMinorUnits(share.amountMinor, input.currency),
            percentage: basisPointsToPercentage(basisPoints[index]),
          })),
        };
      }

      case "exact": {
        const exact = input.exactAmounts ?? [];
        if (exact.length !== userIds.length) {
          return fail("invalid_split", "Every participant needs an amount in an exact split.");
        }

        const splits: PlannedSplit[] = exact.map((entry) => {
          const amountMinor = toMinorUnits(entry.amount, input.currency);
          return {
            userId: entry.userId,
            amountMinor,
            amount: fromMinorUnits(amountMinor, input.currency),
          };
        });

        const sum = sumMinor(splits.map((split) => split.amountMinor));
        if (sum !== totalMinor) {
          return fail(
            "exact_total_mismatch",
            `The shares add up to ${fromMinorUnits(sum, input.currency)} and the expense is ${fromMinorUnits(totalMinor, input.currency)}.`
          );
        }

        return { ok: true, totalMinor, splits };
      }

      default:
        return fail("invalid_split", `Unknown split type: ${String(input.splitType)}`);
    }
  } catch (error) {
    if (error instanceof MoneyError) {
      const code: SplitPlanErrorCode =
        error.code === "percentage_total"
          ? "percentage_total"
          : error.code === "invalid_weight" || error.code === "duplicate_participant"
            ? "invalid_weight"
            : "invalid_split";
      return fail(code, error.message);
    }
    throw error;
  }
}

/**
 * Whether a submitted plan is the stored expense unchanged.
 *
 * This is what keeps an untouched save from moving money (#125 and the legacy rows behind it): an
 * expense stored before the exact rule may not reproduce under it, and the honest answer there is to
 * refuse the save with a clear message rather than silently rewrite someone's balances.
 */
export function isUnchangedSave(
  stored: StoredExpense,
  submitted: { totalMinor: number; splitType: SplitKind; splits: { userId: string; amountMinor: number }[] }
): boolean {
  if (stored.amountMinor !== submitted.totalMinor) return false;
  if (stored.splitType !== submitted.splitType) return false;
  if (stored.splits.length !== submitted.splits.length) return false;

  const storedById = new Map(stored.splits.map((split) => [split.userId, split.amountMinor]));
  return submitted.splits.every((split) => storedById.get(split.userId) === split.amountMinor);
}
