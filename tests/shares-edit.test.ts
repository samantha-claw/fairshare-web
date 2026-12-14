import { describe, expect, it } from "vitest";
import { buildSharesDraft, savedShareWeight, summarizeShares } from "@/lib/shares-edit";
import { decideSave } from "@/lib/split-plan";

const base = { currency: "USD", amount: "10.00", memberIds: ["a", "b"], weights: new Map([["a", 1], ["b", 2]]) };

describe("shares edit preview", () => {
  it("shows saved weights and exact saved amounts and leaves unchanged money alone", () => {
    const rows = [{ userId: "a", amount: 3.34, shares: 1 }, { userId: "b", amount: 6.66, shares: 2 }];
    const draft = buildSharesDraft({ ...base, stored: { amount: "10", rows } });
    expect(draft).toEqual({ rows, valid: true, saved: true });
    const stored = { name: "Trip", paidBy: "a", category: "travel", amountMinor: 1000, currency: "USD", splitType: "shares" as const,
      splits: rows.map((row) => ({ userId: row.userId, amountMinor: Math.round(row.amount * 100), weight: row.shares })) };
    expect(decideSave(stored, { ...stored, totalMinor: 1000 })).toEqual({ kind: "unchanged" });
    expect(decideSave(stored, { ...stored, name: "Train", totalMinor: 1000 })).toEqual({ kind: "write", splits: "keep-stored" });
    expect(buildSharesDraft({ ...base, amount: "12", stored: { amount: "10", rows } }).rows.map((row) => row.amount)).toEqual([4, 8]);
  });
  it("uses the same allocator as the server when the inputs change", () => {
    expect(buildSharesDraft(base).rows.map((row) => row.amount)).toEqual([3.33, 6.67]);
    expect(buildSharesDraft({ ...base, weights: new Map([["a", 1], ["b", 3]]) }).rows.map((row) => row.amount)).toEqual([2.5, 7.5]);
    expect(buildSharesDraft({ ...base, amount: "0.01" }).rows.map((row) => [row.shares, row.amount])).toEqual([[1, 0], [2, 0.01]]);
  });
  it("shows legacy saved amounts without inventing weights or enabling an ambiguous save", () => {
    const rows = [{ userId: "a", amount: 3.34 }, { userId: "b", amount: 6.66 }];
    const stored = { amount: "10", rows };
    expect(buildSharesDraft({ ...base, weights: new Map(), stored })).toEqual({ rows, valid: false, saved: true });
    expect(buildSharesDraft({ ...base, weights: new Map([["a", 1]]), stored }).valid).toBe(false);
    expect(buildSharesDraft({ ...base, stored }).valid).toBe(true);
    // #129: one share each is a choice the user made here, not the seed, so it is savable.
    expect(buildSharesDraft({ ...base, weights: new Map([["a", 1], ["b", 1]]), stored })).toEqual({
      rows: [{ userId: "a", amount: 5, shares: 1 }, { userId: "b", amount: 5, shares: 1 }],
      valid: true,
      saved: false,
    });
    expect(buildSharesDraft({ ...base, weights: new Map([["a", 2], ["b", 0]]), stored }).valid).toBe(false);
    const equal = buildSharesDraft({ ...base, weights: new Map(), stored: { amount: "10", rows: rows.map((row) => ({ ...row, amount: 5 })) } });
    expect(equal.rows.map((row) => row.shares)).toEqual([1, 1]);
    expect(equal.valid).toBe(true);
    expect(savedShareWeight(null)).toBeUndefined();
    expect(savedShareWeight("0")).toBe(0);
    expect(savedShareWeight("2")).toBe(2);
  });
  it("rejects fractional shares, out-of-range weights and invalid amounts", () => {
    for (const weight of [1.5, 2147483648]) expect(buildSharesDraft({ ...base, weights: new Map([["a", weight]]) }).valid).toBe(false);
    expect(buildSharesDraft({ ...base, amount: "10oops" }).valid).toBe(false);
  });
  it("counts the inferred equal seed and refuses a zero denominator in the summary", () => {
    const rows = [{ userId: "a", amount: 3.34 }, { userId: "b", amount: 3.33 }, { userId: "c", amount: 3.33 }];
    const draft = buildSharesDraft({ ...base, memberIds: ["a", "b", "c"], weights: new Map(), stored: { amount: "10", rows } });
    expect(summarizeShares(draft, 10)).toEqual({ totalShares: 3, perShare: 10 / 3 });
    expect(summarizeShares({ ...draft, rows: [] }, 10)).toBeNull();
    expect(summarizeShares(draft, Infinity)).toBeNull();
  });
  it("leaves a blank member outside a new shares expense", () => {
    const draft = buildSharesDraft({ ...base, weights: new Map([["a", 2]]) });
    expect(draft.rows).toEqual([{ userId: "a", amount: 10, shares: 2 }]);
    expect(summarizeShares(draft, 10)).toEqual({ totalShares: 2, perShare: 5 });
  });

});
