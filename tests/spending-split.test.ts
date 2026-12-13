import { describe, expect, it } from "vitest";
import { spendingSplit } from "../lib/spending-split";

describe("#103 spending breakdown split", () => {
  it("has no split when there is nothing owed in either direction", () => {
    expect(spendingSplit(0, 0)).toBeNull();
  });

  it("does not tell an empty account that it owes everything", () => {
    // The old expression divided by `total || 1`, which turned 0/0 into 0% and 100%.
    expect(spendingSplit(0, 0)).not.toEqual({ owedToMe: 0, iOwe: 100 });
  });

  it("gives the whole share to the side that exists", () => {
    expect(spendingSplit(25, 0)).toEqual({ owedToMe: 100, iOwe: 0 });
    expect(spendingSplit(0, 25)).toEqual({ owedToMe: 0, iOwe: 100 });
  });

  it("always reports a pair that sums to 100", () => {
    for (const [owed, owing] of [[1, 2], [2, 1], [7, 3], [0.1, 0.2], [33, 67], [99, 1]]) {
      const split = spendingSplit(owed, owing);
      expect(split).not.toBeNull();
      expect(split!.owedToMe + split!.iOwe).toBe(100);
      expect(split!.owedToMe).toBeGreaterThanOrEqual(0);
      expect(split!.owedToMe).toBeLessThanOrEqual(100);
    }
  });

  it("rounds at a half boundary without losing the complement", () => {
    // 1/8 is 12.5%: the owed share rounds to 13, so the owing share has to be 87. Rounding the two
    // sides independently gives 13 and 88, which reads as 101% of a total.
    const split = spendingSplit(1, 7);
    expect(split).toEqual({ owedToMe: 13, iOwe: 87 });
    expect(split!.owedToMe + split!.iOwe).toBe(100);
  });

  it("treats junk as nothing rather than producing a share", () => {
    expect(spendingSplit(Number.NaN, Number.NaN)).toBeNull();
    expect(spendingSplit(-5, 0)).toBeNull();
    expect(spendingSplit(Number.POSITIVE_INFINITY, 0)).toBeNull();
  });
});
