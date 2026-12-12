// [API] Stage 2B Step 5: the plan that the server action will store.
//
// These test the rule, not the plumbing: which split each mode produces, what it refuses, and the
// untouched-save comparison that keeps a legacy row from moving money. The action itself, and the
// RPC behind it, are proven by supabase/tests/money_vectors.sql, split_weights.sql and the ordering
// block in expense_split_invariants.sql; nothing here opens a session.

import { describe, expect, it } from "vitest";

import { isUnchangedSave, planSplit, type SplitPlanResult } from "@/lib/split-plan";

function planned(result: SplitPlanResult) {
  if (!result.ok) throw new Error(`expected a plan, got ${result.code}: ${result.message}`);
  return result;
}

describe("equal splits", () => {
  it("splits 10.00 three ways and the shares sum to the amount exactly", () => {
    const plan = planned(
      planSplit({
        currency: "USD",
        amount: "10.00",
        splitType: "equal",
        participants: [{ userId: "a" }, { userId: "b" }, { userId: "c" }],
      })
    );

    expect(plan.totalMinor).toBe(1000);
    expect(plan.splits.map((split) => split.amount)).toEqual(["3.34", "3.33", "3.33"]);
    expect(plan.splits.reduce((sum, split) => sum + split.amountMinor, 0)).toBe(1000);
  });

  it("respects the currency's precision", () => {
    const plan = planned(
      planSplit({
        currency: "JPY",
        amount: "1235",
        splitType: "equal",
        participants: [{ userId: "a" }, { userId: "b" }],
      })
    );

    expect(plan.splits.map((split) => split.amount)).toEqual(["618", "617"]);
  });
});

describe("shares splits", () => {
  it("keeps the weight on the split as well as the amount", () => {
    const plan = planned(
      planSplit({
        currency: "USD",
        amount: "10.00",
        splitType: "shares",
        participants: [
          { userId: "a", weight: 1 },
          { userId: "b", weight: 2 },
        ],
      })
    );

    expect(plan.splits).toEqual([
      { userId: "a", amountMinor: 333, amount: "3.33", shares: 1 },
      { userId: "b", amountMinor: 667, amount: "6.67", shares: 2 },
    ]);
  });

  it("refuses weights that cannot be allocated", () => {
    const result = planSplit({
      currency: "USD",
      amount: "10.00",
      splitType: "shares",
      participants: [
        { userId: "a", weight: 0 },
        { userId: "b", weight: 0 },
      ],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("invalid_weight");
  });
});

describe("percentage splits", () => {
  it("distributes the remainder instead of losing the cent", () => {
    const plan = planned(
      planSplit({
        currency: "USD",
        amount: "10.00",
        splitType: "percentage",
        participants: [
          { userId: "a", weight: 33.33 },
          { userId: "b", weight: 33.33 },
          { userId: "c", weight: 33.34 },
        ],
      })
    );

    expect(plan.splits.map((split) => split.amount)).toEqual(["3.33", "3.33", "3.34"]);
    expect(plan.splits.map((split) => split.percentage)).toEqual(["33.33", "33.33", "33.34"]);
    expect(plan.splits.reduce((sum, split) => sum + split.amountMinor, 0)).toBe(1000);
  });

  it("refuses percentages that do not total exactly 100", () => {
    const result = planSplit({
      currency: "USD",
      amount: "10.00",
      splitType: "percentage",
      participants: [
        { userId: "a", weight: 33.33 },
        { userId: "b", weight: 33.33 },
        { userId: "c", weight: 33.33 },
      ],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("percentage_total");
  });
});

describe("exact splits", () => {
  it("accepts amounts that add up", () => {
    const plan = planned(
      planSplit({
        currency: "USD",
        amount: "10.00",
        splitType: "exact",
        participants: [{ userId: "a" }, { userId: "b" }],
        exactAmounts: [
          { userId: "a", amount: "4.00" },
          { userId: "b", amount: "6.00" },
        ],
      })
    );

    expect(plan.splits.map((split) => split.amount)).toEqual(["4.00", "6.00"]);
  });

  it("refuses the one-cent gap the old tolerance allowed", () => {
    const result = planSplit({
      currency: "USD",
      amount: "10.00",
      splitType: "exact",
      participants: [{ userId: "a" }, { userId: "b" }, { userId: "c" }],
      exactAmounts: [
        { userId: "a", amount: "3.33" },
        { userId: "b", amount: "3.33" },
        { userId: "c", amount: "3.33" },
      ],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("exact_total_mismatch");
      expect(result.message).toContain("9.99");
      expect(result.message).toContain("10.00");
    }
  });
});

describe("refusals that do not depend on the mode", () => {
  it("refuses an unparseable amount", () => {
    const result = planSplit({
      currency: "USD",
      amount: "1,5",
      splitType: "equal",
      participants: [{ userId: "a" }],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("invalid_amount");
  });

  it("refuses more precision than the currency holds rather than rounding it", () => {
    const result = planSplit({
      currency: "USD",
      amount: "10.005",
      splitType: "equal",
      participants: [{ userId: "a" }],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("invalid_amount");
  });

  it("refuses zero and negative amounts", () => {
    for (const amount of ["0", "-5.00"]) {
      const result = planSplit({
        currency: "USD",
        amount,
        splitType: "equal",
        participants: [{ userId: "a" }],
      });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe("invalid_amount");
    }
  });

  it("refuses a split with nobody in it", () => {
    const result = planSplit({
      currency: "USD",
      amount: "10.00",
      splitType: "equal",
      participants: [],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("empty_participants");
  });
});

describe("isUnchangedSave", () => {
  const stored = {
    amountMinor: 1000,
    splitType: "shares" as const,
    splits: [
      { userId: "a", amountMinor: 333 },
      { userId: "b", amountMinor: 667 },
    ],
  };

  it("sees an untouched save", () => {
    expect(
      isUnchangedSave(stored, {
        totalMinor: 1000,
        splitType: "shares",
        splits: [
          { userId: "b", amountMinor: 667 },
          { userId: "a", amountMinor: 333 },
        ],
      })
    ).toBe(true);
  });

  it("sees a changed amount, a changed type, a changed participant and a changed share", () => {
    const base = {
      totalMinor: 1000,
      splitType: "shares" as const,
      splits: [
        { userId: "a", amountMinor: 333 },
        { userId: "b", amountMinor: 667 },
      ],
    };

    expect(isUnchangedSave(stored, { ...base, totalMinor: 1001 })).toBe(false);
    expect(isUnchangedSave(stored, { ...base, splitType: "equal" as const })).toBe(false);
    expect(
      isUnchangedSave(stored, {
        ...base,
        splits: [
          { userId: "a", amountMinor: 333 },
          { userId: "c", amountMinor: 667 },
        ],
      })
    ).toBe(false);
    expect(
      isUnchangedSave(stored, {
        ...base,
        splits: [
          { userId: "a", amountMinor: 334 },
          { userId: "b", amountMinor: 666 },
        ],
      })
    ).toBe(false);
  });
});
