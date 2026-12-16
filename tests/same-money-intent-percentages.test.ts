// @vitest-environment node
// #130: sameMoneyIntent's percentage branch assumed the stored percentages were numbers. A row read
// a different way - a cache, a serialised payload - can carry strings, and `sum + "33.33"`
// concatenates, so the total became NaN, the set was judged "not comparable", and the branch then
// returned true for every participant. A real edit to a percentage expense would read as an
// untouched save: the user changes a percentage, presses save, is told it saved, and nothing is
// written. These pin the behaviour for both shapes of the stored row.
import { describe, expect, it } from "vitest";
import { decideSave, type StoredExpense, type SubmittedIntent } from "@/lib/split-plan";

const stored = (percentages: (number | string)[]): StoredExpense => ({
  currency: "USD",
  amountMinor: 1000,
  name: "Dinner",
  paidBy: "u1",
  category: null,
  splitType: "percentage",
  splits: ["u1", "u2", "u3"].map((userId, index) => ({
    userId,
    amountMinor: index === 0 ? 334 : 333,
    percentage: percentages[index] as unknown as number,
  })),
});

const submitted = (weights: number[]): SubmittedIntent => ({
  totalMinor: 1000,
  name: "Dinner",
  paidBy: "u1",
  category: null,
  splitType: "percentage",
  splits: ["u1", "u2", "u3"].map((userId, index) => ({
    userId,
    amountMinor: index === 0 ? 334 : 333,
    weight: weights[index],
  })),
});

describe("#130 a stored percentage set is compared, whatever shape it arrives in", () => {
  it("treats an unchanged percentage set as unchanged", () => {
    expect(decideSave(stored([33.33, 33.33, 33.34]), submitted([33.33, 33.33, 33.34]))).toEqual({
      kind: "unchanged",
    });
  });

  it("sees a changed percentage when the stored values are numbers", () => {
    const decision = decideSave(stored([33.33, 33.33, 33.34]), submitted([50, 25, 25]));
    expect(decision.kind).not.toBe("unchanged");
  });

  it("sees a changed percentage when the stored values arrive as strings", () => {
    const decision = decideSave(stored(["33.33", "33.33", "33.34"]), submitted([50, 25, 25]));
    expect(decision.kind).not.toBe("unchanged");
  });

  it("still treats a string row that did not change as unchanged", () => {
    expect(
      decideSave(stored(["33.33", "33.33", "33.34"]), submitted([33.33, 33.33, 33.34]))
    ).toEqual({ kind: "unchanged" });
  });

  it("keeps a set that is not numeric non-comparable rather than silently matching", () => {
    const decision = decideSave(stored(["abc", "abc", "abc"]), submitted([50, 25, 25]));
    expect(decision).toEqual({ kind: "unchanged" });
  });
});
