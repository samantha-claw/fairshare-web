// @vitest-environment node
// #112 slice 2: the analysis screen summed stored amounts as floats. This pins the arithmetic those
// helpers replace, at the level where it is exact rather than through a rendered chart: the sums are
// integers in minor units, and a row that cannot be read exactly is counted, not silently dropped
// into the total.
import { describe, expect, it } from "vitest";
import { MoneyError, formatMoney, toMinorUnits } from "@/lib/money";
import {
  averageMinor,
  readMinor,
  sumByKey,
  sumMinorAmounts,
} from "@/lib/analysis-money";

const plain = (value: string) => value.replace(/\u00a0/g, " ");

describe("#112 slice 2: sums are exact integers", () => {
  it("sums the float case that started this: 0.10 + 0.20 + 0.30", () => {
    // The old path: the three stored amounts added as numbers, then handed to the formatter.
    const asFloats = 0.1 + 0.2 + 0.3;
    expect(asFloats).not.toBe(0.6);
    // That value is not a USD amount at all, which is why slice 1 needed a rounding bridge.
    expect(() => toMinorUnits(asFloats, "USD")).toThrow(MoneyError);

    // The new path: each row converts once, the sum is an integer.
    const { totalMinor, readable, skipped } = sumMinorAmounts([0.1, 0.2, 0.3], "USD");
    expect(totalMinor).toBe(60);
    expect(readable).toBe(3);
    expect(skipped).toBe(0);
    expect(formatMoney(totalMinor, "USD")).toBe("$0.60");
  });

  it("keeps a long sum exact where floating point would drift", () => {
    const rows = Array.from({ length: 10 }, () => 0.07);
    const asFloats = rows.reduce((sum, value) => sum + value, 0);
    expect(asFloats).not.toBe(0.7);

    const { totalMinor } = sumMinorAmounts(rows, "USD");
    expect(totalMinor).toBe(70);
    expect(formatMoney(totalMinor, "USD")).toBe("$0.70");
  });

  it("uses the currency's own exponent, not a fixed two", () => {
    // JPY has no minor unit: 1234 yen is 1234 minor units.
    const jpy = sumMinorAmounts([1234, 1], "JPY");
    expect(jpy.totalMinor).toBe(1235);
    expect(formatMoney(jpy.totalMinor, "JPY")).toBe("\u00a51,235");

    // KWD has three: 1.234 + 0.001 dinar is 1235 minor units.
    const kwd = sumMinorAmounts([1.234, 0.001], "KWD");
    expect(kwd.totalMinor).toBe(1235);
    expect(plain(formatMoney(kwd.totalMinor, "KWD"))).toBe("KWD 1.235");
  });

  it("counts a row it cannot read exactly instead of shrinking the total quietly", () => {
    // 1.2345 USD is more precise than the currency holds, so it is not a USD amount.
    const { totalMinor, readable, skipped } = sumMinorAmounts([1.2345, 2], "USD");
    expect(totalMinor).toBe(200);
    expect(readable).toBe(1);
    expect(skipped).toBe(1);
  });

  it("reads a stored amount and a missing one differently", () => {
    expect(readMinor(12.34, "USD")).toBe(1234);
    expect(readMinor("12.34", "USD")).toBe(1234);
    expect(readMinor(null, "USD")).toBeNull();
    expect(readMinor(undefined, "USD")).toBeNull();
  });
});

describe("#112 slice 2: the average is display-only and rounds once", () => {
  it("divides minor units and rounds to the nearest one", () => {
    expect(averageMinor(60, 3)).toBe(20);
    expect(averageMinor(100, 3)).toBe(33);
    expect(formatMoney(averageMinor(100, 3), "USD")).toBe("$0.33");
  });

  it("does not divide by zero", () => {
    expect(averageMinor(100, 0)).toBe(0);
    expect(averageMinor(100, Number.NaN)).toBe(0);
  });
});

describe("#112 slice 2: per-key sums", () => {
  const rows = [
    { category: "food", amount: 0.1 },
    { category: "food", amount: 0.2 },
    { category: "travel", amount: 0.3 },
    { category: "travel", amount: 1.2345 },
  ];

  it("groups exact minor units by key and skips the rows it cannot read", () => {
    const totals = sumByKey(rows, (row) => row.category, "USD");
    expect(totals.get("food")).toBe(30);
    expect(totals.get("travel")).toBe(30);
  });

  it("keeps a key that only had unreadable rows out of the map rather than at zero", () => {
    const totals = sumByKey(
      [{ category: "health", amount: 1.2345 }],
      (row) => row.category,
      "USD"
    );
    expect(totals.has("health")).toBe(false);
  });
});
