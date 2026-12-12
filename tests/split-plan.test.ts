// [API] Stage 2B Step 5: the plan that the server action will store.
//
// These test the rule, not the plumbing: which split each mode produces, what it refuses, and the
// untouched-save comparison that keeps a legacy row from moving money. The action itself, and the
// RPC behind it, are proven by supabase/tests/money_vectors.sql, split_weights.sql and the ordering
// block in expense_split_invariants.sql; nothing here opens a session.

import { describe, expect, it } from "vitest";

import { decideSave, planSplit, type SplitPlanResult } from "@/lib/split-plan";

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

describe("decideSave", () => {
  const stored = {
    currency: "USD",
    amountMinor: 1000,
    name: "Groceries",
    paidBy: "a",
    category: "food",
    splitType: "shares" as const,
    splits: [
      { userId: "a", amountMinor: 334, weight: 1 },
      { userId: "b", amountMinor: 666, weight: 2 },
    ],
  };

  const intent = {
    totalMinor: 1000,
    name: "Groceries",
    paidBy: "a",
    category: "food",
    splitType: "shares" as const,
    splits: [
      { userId: "a", amountMinor: 334, weight: 1 },
      { userId: "b", amountMinor: 666, weight: 2 },
    ],
  };

  it("treats a genuinely identical save as untouched", () => {
    expect(decideSave(stored, intent)).toEqual({ kind: "unchanged" });
  });

  it("writes a rename, a new payer and a new category rather than calling them unchanged", () => {
    expect(decideSave(stored, { ...intent, name: "Groceries and coffee" })).toEqual({ kind: "write" });
    expect(decideSave(stored, { ...intent, paidBy: "b" })).toEqual({ kind: "write" });
    expect(decideSave(stored, { ...intent, category: "travel" })).toEqual({ kind: "write" });
  });

  it("writes a changed amount, a changed mode, a changed person and a changed share", () => {
    expect(decideSave(stored, { ...intent, totalMinor: 1001 })).toEqual({ kind: "write" });
    expect(decideSave(stored, { ...intent, splitType: "equal" })).toEqual({ kind: "write" });
    expect(
      decideSave(stored, {
        ...intent,
        splits: [
          { userId: "a", amountMinor: 334, weight: 1 },
          { userId: "c", amountMinor: 666, weight: 2 },
        ],
      })
    ).toEqual({ kind: "write" });
    expect(
      decideSave(stored, {
        ...intent,
        splits: [
          { userId: "a", amountMinor: 334, weight: 2 },
          { userId: "b", amountMinor: 666, weight: 1 },
        ],
      })
    ).toEqual({ kind: "write" });
  });

  it("refuses the legacy shares row the old write path actually left behind", () => {
    // Stored 3.34/6.66 with no weight. The form seeds 1 per person, so the preview is 5.00/5.00 and
    // the amounts never match. Comparing amounts first would call this "changed" and write 5.00 over
    // 3.34 - the #125 bug. The missing weight is therefore decided first, on the weights alone.
    const decision = decideSave(
      {
        ...stored,
        splits: [
          { userId: "a", amountMinor: 334, weight: null },
          { userId: "b", amountMinor: 666, weight: null },
        ],
      },
      {
        ...intent,
        splits: [
          { userId: "a", amountMinor: 500, weight: 1 },
          { userId: "b", amountMinor: 500, weight: 1 },
        ],
      }
    );

    expect(decision.kind).toBe("refused");
    if (decision.kind === "refused") {
      expect(decision.code).toBe("missing_weight");
      expect(decision.message).toContain("$3.34 and $6.66");
      expect(decision.message).not.toContain("restore");
    }
  });

  it("writes an even legacy row, because one share each reproduces its money exactly", () => {
    const decision = decideSave(
      {
        ...stored,
        splits: [
          { userId: "a", amountMinor: 500, weight: null },
          { userId: "b", amountMinor: 500, weight: null },
        ],
      },
      {
        ...intent,
        splits: [
          { userId: "a", amountMinor: 500, weight: 1 },
          { userId: "b", amountMinor: 500, weight: 1 },
        ],
      }
    );

    expect(decision).toEqual({ kind: "write" });
  });

  it("writes a legacy row once the user supplies weights of their own", () => {
    const legacy = {
      ...stored,
      splits: [
        { userId: "a", amountMinor: 334, weight: null },
        { userId: "b", amountMinor: 666, weight: null },
      ],
    };

    expect(
      decideSave(legacy, {
        ...intent,
        splits: [
          { userId: "a", amountMinor: 333, weight: 1 },
          { userId: "b", amountMinor: 667, weight: 2 },
        ],
      })
    ).toEqual({ kind: "write" });

    // Even an edit that leaves the amounts alone is a write once a real weight is supplied, because
    // storing that weight is the point.
    expect(
      decideSave(legacy, {
        ...intent,
        splits: [
          { userId: "a", amountMinor: 334, weight: 1 },
          { userId: "b", amountMinor: 666, weight: 3 },
        ],
      })
    ).toEqual({ kind: "write" });
  });

  it("formats the stored amounts in the row's own currency", () => {
    const decision = decideSave(
      {
        ...stored,
        currency: "JPY",
        amountMinor: 1235,
        splits: [
          { userId: "a", amountMinor: 700, weight: null },
          { userId: "b", amountMinor: 535, weight: null },
        ],
      },
      {
        ...intent,
        totalMinor: 1235,
        splits: [
          { userId: "a", amountMinor: 618, weight: 1 },
          { userId: "b", amountMinor: 617, weight: 1 },
        ],
      }
    );

    expect(decision.kind).toBe("refused");
    if (decision.kind === "refused") {
      expect(decision.message).toContain("¥700");
      expect(decision.message).not.toContain("700.00");
    }
  });

  it("refuses a changed legacy row whose weights are still only the seed", () => {
    // Changing the amount does not license inventing the weights: the money would still move on a
    // ratio nobody chose.
    const decision = decideSave(
      {
        ...stored,
        splits: [
          { userId: "a", amountMinor: 334, weight: null },
          { userId: "b", amountMinor: 666, weight: null },
        ],
      },
      {
        ...intent,
        totalMinor: 2000,
        splits: [
          { userId: "a", amountMinor: 1000, weight: 1 },
          { userId: "b", amountMinor: 1000, weight: 1 },
        ],
      }
    );

    expect(decision.kind).toBe("refused");
  });

  it("does not demand a weight from a mode that carries none", () => {
    const equalStored = {
      ...stored,
      splitType: "equal" as const,
      splits: [
        { userId: "a", amountMinor: 500, weight: null },
        { userId: "b", amountMinor: 500, weight: null },
      ],
    };

    expect(
      decideSave(equalStored, {
        ...intent,
        splitType: "equal",
        splits: [
          { userId: "a", amountMinor: 500 },
          { userId: "b", amountMinor: 500 },
        ],
      })
    ).toEqual({ kind: "unchanged" });
  });
});
