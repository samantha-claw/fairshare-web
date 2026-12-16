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

/** What the selector and the form can actually render: no "custom" (#50). */
export type StoredSplitType = "equal" | "exact" | "percentage" | "shares";

/**
 * #50: a stored split type, mapped to one the UI can render. The database enum never contains
 * "custom", but older rows and callers still use the name, and it means an exact split. Anything
 * unrecognised falls back to "equal" rather than reaching the selector as a type it cannot render.
 */
export function storedSplitType(raw: string | null | undefined): StoredSplitType {
  if (raw === "custom") return "exact";
  if (raw === "exact" || raw === "percentage" || raw === "shares") return raw;
  return "equal";
}

/** The row being edited, as stored, for the untouched-save decision. */
export interface StoredExpense {
  currency: string;
  amountMinor: number;
  name: string;
  paidBy: string;
  category: string | null;
  splitType: SplitKind;
  splits: {
    userId: string;
    amountMinor: number;
    weight?: number | null;
    percentage?: number | null;
  }[];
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
  /** Write it. `splits` says whether to recompute them or carry the stored ones through untouched. */
  | { kind: "write"; splits: "replan" | "keep-stored" }
  | { kind: "refused"; code: "missing_weight" | "stored_sum_mismatch"; message: string };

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
 * The rule for equal, shares and percentage is that the stored money is never recomputed unless the
 * user changed something the money depends on: the typed total, the mode, who is in the split, or the
 * weights. Comparing derived cents instead would rewrite rows the allocator no longer reproduces -
 * 3.33/3.33/3.33 stored against 10.00 comes back as 3.34/3.33/3.33 today - so an untouched save would
 * move a cent for no reason. Only an exact split carries the amounts themselves as intent, so only
 * there is the amount comparison the decision.
 *
 * A change to a non-money field (a rename, a new payer, a new category) writes the row with its
 * stored splits carried through, so the money is not touched on the way past.
 *
 * The one case intent cannot decide is a `shares` expense stored before expense_splits.shares
 * existed: its weights are NULL, the form seeds 1 per person, and the preview is therefore an even
 * split. If the user supplied weights of their own it writes; if the seed alone reproduces the stored
 * amounts it writes too, because one share each on an even row is not an invention; anything else is
 * refused by name rather than rewritten.
 */
export function decideSave(stored: StoredExpense, submitted: SubmittedIntent): SaveDecision {
  if (submitted.splitType === "shares" && stored.splitType === "shares") {
    const weightsMissing = stored.splits.some(
      (split) => split.weight === null || split.weight === undefined
    );

    if (weightsMissing) {
      // #129: any weight the form carries is one the user supplied. The form no longer seeds a 1 for
      // a row nobody touched (an untouched legacy row returns from `buildSharesDraft` with no
      // shares at all), so a submitted 1 is a choice — "one share each" — and it writes.
      const userSuppliedWeight = submitted.splits.some((split) => split.weight !== undefined);
      if (userSuppliedWeight) return { kind: "write", splits: "replan" };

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
      if (seedReproducesStored) return { kind: "write", splits: "replan" };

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
  }

  if (!sameMoneyIntent(stored, submitted)) return { kind: "write", splits: "replan" };

  const identitySame =
    stored.name === submitted.name &&
    stored.paidBy === submitted.paidBy &&
    (stored.category ?? null) === (submitted.category ?? null);

  if (!identitySame) {
    // Carrying the stored splits through only works if they still add up to the expense. When they do
    // not, the RPC would refuse with its own wording ("Got 9.98 expected 10.00"), so say it here.
    const storedSum = stored.splits.reduce((sum, split) => sum + split.amountMinor, 0);
    if (storedSum !== stored.amountMinor) {
      return {
        kind: "refused",
        code: "stored_sum_mismatch",
        message:
          `This expense's saved splits add up to ${formatMoney(storedSum, stored.currency)} but the ` +
          `expense is ${formatMoney(stored.amountMinor, stored.currency)}, so it cannot be saved as it ` +
          `stands. Re-enter the split and save again.`,
      };
    }
    return { kind: "write", splits: "keep-stored" };
  }

  return { kind: "unchanged" };
}

/** Everything the stored money is a function of, and nothing else. */
function sameMoneyIntent(stored: StoredExpense, submitted: SubmittedIntent): boolean {
  if (stored.splitType !== submitted.splitType) return false;
  if (stored.amountMinor !== submitted.totalMinor) return false;
  if (stored.splits.length !== submitted.splits.length) return false;

  const storedById = new Map(stored.splits.map((split) => [split.userId, split]));
  if (!submitted.splits.every((split) => storedById.has(split.userId))) return false;

  if (submitted.splitType === "exact") {
    // The amounts are the intent here, so they have to match.
    return submitted.splits.every(
      (split) => storedById.get(split.userId)?.amountMinor === split.amountMinor
    );
  }

  if (submitted.splitType === "shares") {
    return submitted.splits.every((split) => {
      const storedSplit = storedById.get(split.userId);
      if (storedSplit?.weight === null || storedSplit?.weight === undefined) return false;
      return split.weight === undefined || split.weight === storedSplit.weight;
    });
  }

  if (submitted.splitType === "percentage") {
    // Percentages are compared only when the stored row has a usable set: every split carrying one,
    // and the set totalling exactly 100. A legacy row with none stored, or with a set that does not
    // add up, cannot be compared against percentages the form derived from the amounts - and
    // comparing anyway would send a "percentages must total 100" refusal for a save that changed
    // nothing. In those rows the people and the total are the intent.
    // #130: coerce before adding. A row read a different way - a cache, a serialised payload - can
    // carry the percentages as strings, and `sum + "33.33"` concatenates, which made the total NaN
    // and every such set "not comparable". Not comparable returns true, so a real edit would have
    // read as an untouched save and been silently dropped. Coercing keeps those rows comparable;
    // a value that is not a number still makes the set non-comparable, as it should.
    const asPercent = (value: unknown): number =>
      value === null || value === undefined || value === "" ? NaN : Number(value);
    const storedPercentages = stored.splits.map((split) => asPercent(split.percentage));
    const storedTotal = storedPercentages.reduce<number>((sum, value) => sum + value, 0);
    const comparable =
      storedPercentages.every((value) => Number.isFinite(value)) &&
      Math.round(storedTotal * 100) === 10000;

    if (!comparable) return true;

    return submitted.splits.every((split) => {
      const storedSplit = storedById.get(split.userId);
      if (split.weight === undefined) return true;
      return (
        Math.round(split.weight * 100) ===
        Math.round(asPercent(storedSplit?.percentage) * 100)
      );
    });
  }

  return true;
}

/**
 * The percentage the edit form should start from: what the row stores, or the derived value when it
 * stores nothing. Deriving always rounds each split independently and can miss the exact total the
 * write path requires, so a stored value is never replaced by a derivation of the same row.
 */
export function seedSplitPercentage(
  storedPercentage: number | string | null | undefined,
  derivedPercentage: number
): number {
  if (storedPercentage === null || storedPercentage === undefined) return derivedPercentage;
  const stored = Number(storedPercentage);
  return Number.isFinite(stored) ? stored : derivedPercentage;
}

/** "$3.34 and $6.66", so the message can say what the row holds rather than what it lacks. */
function describeStoredSplits(stored: StoredExpense): string {
  const amounts = stored.splits.map((split) => formatMoney(split.amountMinor, stored.currency));
  if (amounts.length <= 1) return amounts.join("");
  return `${amounts.slice(0, -1).join(", ")} and ${amounts[amounts.length - 1]}`;
}

