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
  formatMoney,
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

/** The row being edited, as stored, for the untouched-save decision. */
export interface StoredExpense {
  currency: string;
  amountMinor: number;
  name: string;
  paidBy: string;
  category: string | null;
  splitType: SplitKind;
  splits: { userId: string; amountMinor: number; weight?: number | null }[];
}

/** What the form says the user wants, in the same shape. */
export interface SubmittedIntent {
  totalMinor: number;
  name: string;
  paidBy: string;
  category: string | null;
  splitType: SplitKind;
  splits: { userId: string; amountMinor: number; weight?: number }[];
}

export type SaveDecision =
  | { kind: "unchanged" }
  | { kind: "write" }
  | { kind: "refused"; code: "missing_weight"; message: string };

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
 * What to do with an edit: write it, treat it as untouched, or refuse it.
 *
 * This is the whole legacy-row rule in one pure function, so it can be tested without a session or a
 * database. It compares everything the user can change - name, payer, category, amount, mode, the
 * people in the split, their amounts and their weights - because a comparison that ignores the payer
 * or the name would report "unchanged" for a real edit and the action would return before writing.
 *
 * The one case that cannot be decided by comparison is a `shares` expense stored before
 * expense_splits.shares existed: its weights are NULL, the form seeds 1 per person, and the preview
 * therefore shows an even split. Treating that as a normal edit would rewrite 3.34/6.66 as 5.00/5.00
 * on an untouched save, which is #125 all over again, so it is refused by name instead.
 */
export function decideSave(stored: StoredExpense, submitted: SubmittedIntent): SaveDecision {
  // The legacy shares case is decided before anything else, and on the weights alone.
  //
  // A shares expense stored before the column existed has no weights. The form seeds 1 per person,
  // so its preview is an even split and can never match the stored amounts - which means an identity
  // comparison over the amounts always says "changed" and would write the invented even split over
  // real money. So: if the stored weights are missing, the only way to tell an untouched save from a
  // real one is whether the user supplied weights of their own. The seed is 1; anything else is
  // theirs. Seed-only means nothing was set, and the save is refused rather than invented.
  if (submitted.splitType === "shares" && stored.splitType === "shares") {
    const weightsMissing = stored.splits.some(
      (split) => split.weight === null || split.weight === undefined
    );

    if (weightsMissing) {
      const userSuppliedWeight = submitted.splits.some(
        (split) => split.weight !== undefined && split.weight !== SEEDED_SHARES
      );
      if (userSuppliedWeight) return { kind: "write" };

      // The seed can be right. On an evenly split legacy row, one share each reproduces the stored
      // money to the cent, so refusing would block the row forever over an input that is already
      // correct. Plan the seed and compare: identical means nothing is invented and it writes.
      const seeded = allocateEqually(
        submitted.totalMinor,
        submitted.splits.map((split) => split.userId)
      );
      const seedReproducesStored =
        seeded.length === stored.splits.length &&
        seeded.every(
          (share) =>
            stored.splits.find((split) => split.userId === share.userId)?.amountMinor ===
            share.amountMinor
        );
      if (seedReproducesStored) return { kind: "write" };

      return {
        kind: "refused",
        code: "missing_weight",
        message:
          `This expense was saved before the app recorded share counts, so the split it started with ` +
          `cannot be read back. It is currently ${describeStoredSplits(stored)}. Enter a share count ` +
          `for each person: counts are relative, so 1 and 2 means a 1:2 split, and the amounts are ` +
          `recalculated to the nearest cent when you save.`,
      };
    }

    const identical = matchesStored(stored, submitted);
    if (!identical) return { kind: "write" };

    const weightsDiffer = stored.splits.some((split) => {
      const submittedSplit = submitted.splits.find((candidate) => candidate.userId === split.userId);
      return submittedSplit?.weight !== split.weight;
    });

    return weightsDiffer ? { kind: "write" } : { kind: "unchanged" };
  }

  return matchesStored(stored, submitted) ? { kind: "unchanged" } : { kind: "write" };
}

/** "$3.34 and $6.66", so the message can say what the row holds rather than what it lacks. */
function describeStoredSplits(stored: StoredExpense): string {
  const amounts = stored.splits.map((split) => formatMoney(split.amountMinor, stored.currency));
  if (amounts.length <= 1) return amounts.join("");
  return `${amounts.slice(0, -1).join(", ")} and ${amounts[amounts.length - 1]}`;
}

/** What the form puts in a weight field it had nothing to seed, which is not a user's choice. */
const SEEDED_SHARES = 1;

function matchesStored(stored: StoredExpense, submitted: SubmittedIntent): boolean {
  return (
    stored.amountMinor === submitted.totalMinor &&
    stored.splitType === submitted.splitType &&
    stored.name === submitted.name &&
    stored.paidBy === submitted.paidBy &&
    (stored.category ?? null) === (submitted.category ?? null) &&
    sameSplits(stored.splits, submitted.splits)
  );
}

function sameSplits(
  stored: StoredExpense["splits"],
  submitted: SubmittedIntent["splits"]
): boolean {
  if (stored.length !== submitted.length) return false;
  const storedById = new Map(stored.map((split) => [split.userId, split.amountMinor]));
  return submitted.every((split) => storedById.get(split.userId) === split.amountMinor);
}
