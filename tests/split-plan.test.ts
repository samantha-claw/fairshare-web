// [API] Stage 2B Step 5: the plan that the server action will store.
//
// These test the rule, not the plumbing: which split each mode produces, what it refuses, and the
// untouched-save comparison that keeps a legacy row from moving money. The action itself, and the
// RPC behind it, are proven by supabase/tests/money_vectors.sql, split_weights.sql and the ordering
// block in expense_split_invariants.sql; nothing here opens a session.

import { describe, expect, it } from "vitest";

import { decideSave, planSplit, seedSplitPercentage, type SplitPlanResult } from "@/lib/split-plan";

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

  it("writes a non-money change without recomputing the splits", () => {
    // The stored cents go back exactly as they are: a rename must not re-derive the money.
    expect(decideSave(stored, { ...intent, name: "Groceries and coffee" })).toEqual({
      kind: "write",
      splits: "keep-stored",
    });
    expect(decideSave(stored, { ...intent, paidBy: "b" })).toEqual({
      kind: "write",
      splits: "keep-stored",
    });
    expect(decideSave(stored, { ...intent, category: "travel" })).toEqual({
      kind: "write",
      splits: "keep-stored",
    });
  });

  it("recomputes when something the money depends on changed", () => {
    expect(decideSave(stored, { ...intent, totalMinor: 1001 })).toEqual({
      kind: "write",
      splits: "replan",
    });
    expect(decideSave(stored, { ...intent, splitType: "equal" })).toEqual({
      kind: "write",
      splits: "replan",
    });
    expect(
      decideSave(stored, {
        ...intent,
        splits: [
          { userId: "a", amountMinor: 334, weight: 1 },
          { userId: "c", amountMinor: 666, weight: 2 },
        ],
      })
    ).toEqual({ kind: "write", splits: "replan" });
    expect(
      decideSave(stored, {
        ...intent,
        splits: [
          { userId: "a", amountMinor: 334, weight: 2 },
          { userId: "b", amountMinor: 666, weight: 1 },
        ],
      })
    ).toEqual({ kind: "write", splits: "replan" });
  });

  it("leaves a non-canonical equal row alone on an untouched save", () => {
    // The old float path left 3.33/3.33/3.33 against 10.00. Today's allocator would produce
    // 3.34/3.33/3.33, so comparing derived cents would move a cent on a save that changed nothing.
    const equalStored = {
      ...stored,
      splitType: "equal" as const,
      splits: [
        { userId: "a", amountMinor: 333, weight: null },
        { userId: "b", amountMinor: 333, weight: null },
        { userId: "c", amountMinor: 333, weight: null },
      ],
    };

    // The preview the form shows is today's allocation, 3.34/3.33/3.33 - not the stored cents.
    expect(
      decideSave(equalStored, {
        ...intent,
        splitType: "equal",
        splits: [
          { userId: "a", amountMinor: 334 },
          { userId: "b", amountMinor: 333 },
          { userId: "c", amountMinor: 333 },
        ],
      })
    ).toEqual({ kind: "unchanged" });
  });

  it("leaves a non-canonical shares row alone on an untouched save", () => {
    // 4.99/4.99 at 1:1 would allocate 5.00/5.00 today; the stored row still must not move.
    const sharesStored = {
      ...stored,
      splits: [
        { userId: "a", amountMinor: 499, weight: 1 },
        { userId: "b", amountMinor: 499, weight: 1 },
      ],
    };

    expect(
      decideSave(sharesStored, {
        ...intent,
        splits: [
          { userId: "a", amountMinor: 500, weight: 1 },
          { userId: "b", amountMinor: 500, weight: 1 },
        ],
      })
    ).toEqual({ kind: "unchanged" });
  });

  it("renames a non-canonical row without touching its cents", () => {
    // 4.99/5.01 at 1:1 is not what the allocator produces today, and it adds up, so a rename must
    // send those exact cents back rather than recompute them to 5.00/5.00.
    const sharesStored = {
      ...stored,
      splits: [
        { userId: "a", amountMinor: 499, weight: 1 },
        { userId: "b", amountMinor: 501, weight: 1 },
      ],
    };

    expect(
      decideSave(sharesStored, {
        ...intent,
        name: "Renamed",
        splits: [
          { userId: "a", amountMinor: 500, weight: 1 },
          { userId: "b", amountMinor: 500, weight: 1 },
        ],
      })
    ).toEqual({ kind: "write", splits: "keep-stored" });
  });

  it("keeps the amount comparison for an exact split, where the amounts are the intent", () => {
    const exactStored = {
      ...stored,
      splitType: "exact" as const,
      splits: [
        { userId: "a", amountMinor: 400, weight: null },
        { userId: "b", amountMinor: 600, weight: null },
      ],
    };

    expect(
      decideSave(exactStored, {
        ...intent,
        splitType: "exact",
        splits: [
          { userId: "a", amountMinor: 400 },
          { userId: "b", amountMinor: 600 },
        ],
      })
    ).toEqual({ kind: "unchanged" });

    expect(
      decideSave(exactStored, {
        ...intent,
        splitType: "exact",
        splits: [
          { userId: "a", amountMinor: 450 },
          { userId: "b", amountMinor: 550 },
        ],
      })
    ).toEqual({ kind: "write", splits: "replan" });
  });

  it("refuses the legacy shares row the old write path actually left behind", () => {
    // Stored 3.34/6.66 with no weight. The form seeds 1 per person, so the preview is 5.00/5.00 and
    // the amounts never match. The missing weight is therefore decided first, on the weights alone.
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

    expect(decision).toEqual({ kind: "write", splits: "replan" });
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
    ).toEqual({ kind: "write", splits: "replan" });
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


  it("leaves a legacy percentage row alone when its stored percentages do not add up", () => {
    // Stored 3.33/3.33/3.34 with percentages that total 99.99, which the old path allowed. The form
    // derives 33.30 each from the amounts, so comparing percentages would replan and the RPC would
    // refuse a save that changed nothing.
    const percentStored = {
      ...stored,
      splitType: "percentage" as const,
      splits: [
        { userId: "a", amountMinor: 333, percentage: 33.33 },
        { userId: "b", amountMinor: 333, percentage: 33.33 },
        { userId: "c", amountMinor: 334, percentage: 33.33 },
      ],
    };

    expect(
      decideSave(percentStored, {
        ...intent,
        splitType: "percentage",
        splits: [
          { userId: "a", amountMinor: 333, weight: 33.3 },
          { userId: "b", amountMinor: 333, weight: 33.3 },
          { userId: "c", amountMinor: 334, weight: 33.4 },
        ],
      })
    ).toEqual({ kind: "unchanged" });
  });

  it("leaves a legacy equal row with a cent remainder alone", () => {
    const equalStored = {
      ...stored,
      splitType: "equal" as const,
      splits: [
        { userId: "a", amountMinor: 333, weight: null },
        { userId: "b", amountMinor: 333, weight: null },
        { userId: "c", amountMinor: 334, weight: null },
      ],
    };

    expect(
      decideSave(equalStored, {
        ...intent,
        splitType: "equal",
        splits: [
          { userId: "a", amountMinor: 334 },
          { userId: "b", amountMinor: 333 },
          { userId: "c", amountMinor: 333 },
        ],
      })
    ).toEqual({ kind: "unchanged" });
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

describe("seeding the edit form from the stored row", () => {
  it("keeps the stored percentage instead of re-deriving it", () => {
    // 1.00 of 3.00 derives to 33.33, and three of those total 99.99. The stored row says 33.34 on the
    // last one, which is what the write path needs.
    expect(seedSplitPercentage(33.34, 33.33)).toBe(33.34);
    expect(seedSplitPercentage("33.34", 33.33)).toBe(33.34);
  });

  it("derives only when the row stores nothing", () => {
    expect(seedSplitPercentage(null, 33.33)).toBe(33.33);
    expect(seedSplitPercentage(undefined, 50)).toBe(50);
  });

  it("leaves a stored percentage row untouched, and refuses the derived one", () => {
    const stored = {
      currency: "USD",
      amountMinor: 300,
      name: "Coffee",
      paidBy: "a",
      category: "food",
      splitType: "percentage" as const,
      splits: [
        { userId: "a", amountMinor: 100, weight: null, percentage: 33.33 },
        { userId: "b", amountMinor: 100, weight: null, percentage: 33.33 },
        { userId: "c", amountMinor: 100, weight: null, percentage: 33.34 },
      ],
    };

    const seeded = stored.splits.map((split) => ({
      userId: split.userId,
      amountMinor: split.amountMinor,
      weight: seedSplitPercentage(split.percentage, 33.33),
    }));

    const intent = {
      totalMinor: 300,
      name: "Coffee",
      paidBy: "a",
      category: "food",
      splitType: "percentage" as const,
      splits: seeded,
    };

    expect(decideSave(stored, intent)).toEqual({ kind: "unchanged" });

    // What the form did before this change: derive every split, so the weights total 99.99 and the
    // write path refuses a save that changed nothing.
    const derived = {
      ...intent,
      splits: stored.splits.map((split) => ({
        userId: split.userId,
        amountMinor: split.amountMinor,
        weight: 33.33,
      })),
    };
    expect(decideSave(stored, derived)).toEqual({ kind: "write", splits: "replan" });

    const plan = planSplit({
      currency: "USD",
      amount: "3.00",
      splitType: "percentage",
      participants: derived.splits.map((split) => ({ userId: split.userId, weight: split.weight })),
    });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.code).toBe("percentage_total");
  });

  it("refuses to carry through stored splits that do not add up", () => {
    // 4.98 + 5.00 against a 10.00 expense: a rename cannot be saved by sending those cents back.
    const stored = {
      currency: "USD",
      amountMinor: 1000,
      name: "Groceries",
      paidBy: "a",
      category: "food",
      splitType: "shares" as const,
      splits: [
        { userId: "a", amountMinor: 498, weight: 1 },
        { userId: "b", amountMinor: 500, weight: 1 },
      ],
    };

    const decision = decideSave(stored, {
      totalMinor: 1000,
      name: "Renamed",
      paidBy: "a",
      category: "food",
      splitType: "shares",
      splits: [
        { userId: "a", amountMinor: 500, weight: 1 },
        { userId: "b", amountMinor: 500, weight: 1 },
      ],
    });

    expect(decision.kind).toBe("refused");
    if (decision.kind === "refused") {
      expect(decision.code).toBe("stored_sum_mismatch");
      expect(decision.message).toContain("$9.98");
      expect(decision.message).toContain("$10.00");
    }
  });

  it("does not refuse an untouched save of a row that does not add up", () => {
    const stored = {
      currency: "USD",
      amountMinor: 1000,
      name: "Groceries",
      paidBy: "a",
      category: "food",
      splitType: "shares" as const,
      splits: [
        { userId: "a", amountMinor: 498, weight: 1 },
        { userId: "b", amountMinor: 500, weight: 1 },
      ],
    };

    expect(
      decideSave(stored, {
        totalMinor: 1000,
        name: "Groceries",
        paidBy: "a",
        category: "food",
        splitType: "shares",
        splits: [
          { userId: "a", amountMinor: 500, weight: 1 },
          { userId: "b", amountMinor: 500, weight: 1 },
        ],
      })
    ).toEqual({ kind: "unchanged" });
  });
  it("matches the 33.33/33.33/33.34 row against the derived 33.30/33.30/33.40", () => {
    // #128: the stored percentages and the ones derived from the amounts disagree. Seeding from the
    // stored row makes the save untouched instead of a normalising write.
    const stored = {
      currency: "USD",
      amountMinor: 1000,
      name: "Dinner",
      paidBy: "a",
      category: "food",
      splitType: "percentage" as const,
      splits: [
        { userId: "a", amountMinor: 333, weight: null, percentage: 33.33 },
        { userId: "b", amountMinor: 333, weight: null, percentage: 33.33 },
        { userId: "c", amountMinor: 334, weight: null, percentage: 33.34 },
      ],
    };

    const seeded = stored.splits.map((split) => ({
      userId: split.userId,
      amountMinor: split.amountMinor,
      weight: seedSplitPercentage(split.percentage, +((split.amountMinor / 1000) * 100).toFixed(2)),
    }));

    expect(
      decideSave(stored, {
        totalMinor: 1000,
        name: "Dinner",
        paidBy: "a",
        category: "food",
        splitType: "percentage",
        splits: seeded,
      })
    ).toEqual({ kind: "unchanged" });
  });
});
