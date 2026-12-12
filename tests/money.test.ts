// [API] Stage 2B step 1: tests for lib/money.ts (RFC #1 / #53).
//
// The three things these have to prove, because the rest of Stage 2B leans on them:
//   1. allocation is total-preserving for every input, not just the friendly ones;
//   2. the tie-break is deterministic, and the test fails if the ordering changes;
//   3. nothing in the path rounds or floats - a value carrying more precision than the currency
//      holds is refused, not silently adjusted.

import { describe, expect, it } from "vitest";

import {
  allocate,
  allocateByPercentages,
  allocateByShares,
  allocateEqually,
  assertExactTotal,
  compareMinor,
  currencyExponent,
  formatMoney,
  fromMinorUnits,
  isSupportedCurrency,
  MoneyError,
  percentToBasisPoints,
  sumMinor,
  toMinorUnits,
} from "@/lib/money";

function errorCode(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (error) {
    return error instanceof MoneyError ? error.code : `unexpected: ${String(error)}`;
  }
}

describe("currency allow-list and exponent", () => {
  it("takes the exponent from the currency, not from a hardcoded 2", () => {
    expect(currencyExponent("USD")).toBe(2);
    expect(currencyExponent("EGP")).toBe(2);
    expect(currencyExponent("JPY")).toBe(0);
    expect(currencyExponent("KWD")).toBe(3);
  });

  it("accepts a code in any case and refuses one outside the list", () => {
    expect(isSupportedCurrency("egp")).toBe(true);
    expect(isSupportedCurrency("EGP")).toBe(true);
    expect(isSupportedCurrency("XYZ")).toBe(false);
    expect(isSupportedCurrency("US")).toBe(false);
    expect(isSupportedCurrency("")).toBe(false);
    expect(errorCode(() => currencyExponent("XYZ"))).toBe("unsupported_currency");
  });
});

describe("parsing to minor units", () => {
  it("parses exact decimals", () => {
    expect(toMinorUnits("12.34", "USD")).toBe(1234);
    expect(toMinorUnits("12.3", "USD")).toBe(1230);
    expect(toMinorUnits("12", "USD")).toBe(1200);
    expect(toMinorUnits(" 12.34 ", "USD")).toBe(1234);
    expect(toMinorUnits("+12.34", "USD")).toBe(1234);
    expect(toMinorUnits("-12.34", "USD")).toBe(-1234);
    expect(toMinorUnits("0", "USD")).toBe(0);
    expect(toMinorUnits("1234", "JPY")).toBe(1234);
    expect(toMinorUnits("1.234", "KWD")).toBe(1234);
  });

  it("refuses more precision than the currency holds instead of rounding it", () => {
    expect(errorCode(() => toMinorUnits("12.345", "USD"))).toBe("invalid_amount");
    expect(errorCode(() => toMinorUnits("1234.5", "JPY"))).toBe("invalid_amount");
  });

  it("refuses anything that is not a plain decimal", () => {
    expect(errorCode(() => toMinorUnits("", "USD"))).toBe("invalid_amount");
    expect(errorCode(() => toMinorUnits("abc", "USD"))).toBe("invalid_amount");
    expect(errorCode(() => toMinorUnits("1e3", "USD"))).toBe("invalid_amount");
    expect(errorCode(() => toMinorUnits("1,234.56", "USD"))).toBe("invalid_amount");
    expect(errorCode(() => toMinorUnits("12,34", "USD"))).toBe("invalid_amount");
    expect(errorCode(() => toMinorUnits("--12", "USD"))).toBe("invalid_amount");
  });

  it("never produces a negative zero", () => {
    expect(Object.is(toMinorUnits("-0.00", "USD"), 0)).toBe(true);
    expect(Object.is(toMinorUnits(-0, "USD"), 0)).toBe(true);
  });

  it("turns a float artifact into an error rather than a cent", () => {
    expect(toMinorUnits(12.34, "USD")).toBe(1234);
    expect(errorCode(() => toMinorUnits(0.1 + 0.2, "USD"))).toBe("invalid_amount");
  });
});

describe("rendering minor units", () => {
  it("renders the exact decimal with the currency's precision", () => {
    expect(fromMinorUnits(1234, "USD")).toBe("12.34");
    expect(fromMinorUnits(-1234, "USD")).toBe("-12.34");
    expect(fromMinorUnits(0, "USD")).toBe("0.00");
    expect(fromMinorUnits(5, "USD")).toBe("0.05");
    expect(fromMinorUnits(1234, "JPY")).toBe("1234");
    expect(fromMinorUnits(1234, "KWD")).toBe("1.234");
  });

  it("keeps the sign below one major unit in the plain decimal form too", () => {
    expect(fromMinorUnits(-5, "USD")).toBe("-0.05");
    expect(fromMinorUnits(5, "USD")).toBe("0.05");
    expect(fromMinorUnits(-5, "KWD")).toBe("-0.005");
  });

  it("round-trips every value it produced", () => {
    for (const [minor, currency] of [
      [1234, "USD"],
      [-1234, "USD"],
      [0, "USD"],
      [999999999999, "USD"],
      [1234, "JPY"],
      [1234, "KWD"],
    ] as const) {
      expect(toMinorUnits(fromMinorUnits(minor, currency), currency)).toBe(minor);
    }
  });

  it("formats for display without doing money arithmetic in floating point", () => {
    expect(formatMoney(1234, "USD")).toBe("$12.34");
    expect(formatMoney(-1234, "USD")).toBe("-$12.34");
    expect(formatMoney(123456789, "USD")).toBe("$1,234,567.89");
    expect(formatMoney(1234, "JPY")).toBe("¥1,234");
    expect(formatMoney(1234, "KWD")).toMatch(/1\.234$/);
  });

  it("keeps the sign of an amount below one major unit", () => {
    // The whole part is 0 for every value under one unit, and -0n is 0n, so a sign taken from the
    // formatted whole part is lost: -5 USD would print as $0.05. A negative cent must stay negative.
    expect(formatMoney(-5, "USD")).toBe("-$0.05");
    expect(formatMoney(-1, "USD")).toBe("-$0.01");
    expect(formatMoney(-99, "USD")).toBe("-$0.99");
    expect(formatMoney(5, "USD")).toBe("$0.05");
  });

  it("keeps it for a three-decimal currency and a zero-decimal one", () => {
    const strip = (text: string) => text.replace(/\u00a0/g, " ");
    expect(strip(formatMoney(-5, "KWD"))).toBe("-KWD 0.005");
    expect(strip(formatMoney(5, "KWD"))).toBe("KWD 0.005");
    expect(formatMoney(-5, "JPY")).toBe("-¥5");
  });

  it("leaves exactly zero unsigned", () => {
    expect(formatMoney(0, "USD")).toBe("$0.00");
    expect(formatMoney(-0, "USD")).toBe("$0.00");
    expect(formatMoney(0, "EGP", "ar-EG")).not.toMatch(/[\u002D\u2212]/);
  });

  it("keeps it in the Arabic locale, where the sign and symbol placement is least obvious", () => {
    const negative = formatMoney(-5, "EGP", "ar-EG");
    const positive = formatMoney(5, "EGP", "ar-EG");

    // Same digits and symbol as the positive rendering, with a sign added and nothing else moved.
    const withoutSign = (text: string) => text.replace(/[\u002D\u2212\u061C\u200E\u200F]/g, "");
    expect(withoutSign(negative)).toBe(withoutSign(positive));
    expect(negative).not.toBe(positive);
    expect(negative).toMatch(/[\u002D\u2212]/);
    expect(negative).not.toMatch(/[0-9]/);
  });

  it("keeps Arabic-Indic digits and the Arabic decimal separator", () => {
    const formatted = formatMoney(123450, "EGP", "ar-EG");
    expect(formatted).not.toMatch(/[0-9]/);
    expect(formatted).toContain("\u066B");
  });
});

describe("allocation is total-preserving", () => {
  it("splits a remainder the same way every time", () => {
    expect(allocateEqually(100, ["a", "b", "c"])).toEqual([
      { userId: "a", amountMinor: 34 },
      { userId: "b", amountMinor: 33 },
      { userId: "c", amountMinor: 33 },
    ]);
    expect(allocateEqually(10, ["a", "b", "c"])).toEqual([
      { userId: "a", amountMinor: 4 },
      { userId: "b", amountMinor: 3 },
      { userId: "c", amountMinor: 3 },
    ]);
  });

  it("gives a single participant the whole amount", () => {
    expect(allocateEqually(1234, ["solo"])).toEqual([{ userId: "solo", amountMinor: 1234 }]);
  });

  it("splits zero into zeros", () => {
    expect(allocateEqually(0, ["a", "b"])).toEqual([
      { userId: "a", amountMinor: 0 },
      { userId: "b", amountMinor: 0 },
    ]);
  });

  it("mirrors a negative total exactly", () => {
    expect(allocateEqually(-100, ["a", "b", "c"])).toEqual([
      { userId: "a", amountMinor: -34 },
      { userId: "b", amountMinor: -33 },
      { userId: "c", amountMinor: -33 },
    ]);
  });

  it("turns a zero share of a negative total into zero, not negative zero", () => {
    expect(allocateEqually(-1, ["a", "b"])).toEqual([
      { userId: "a", amountMinor: -1 },
      { userId: "b", amountMinor: 0 },
    ]);
  });

  it("never drops the last cent", () => {
    expect(allocateEqually(1, ["a", "b", "c"])).toEqual([
      { userId: "a", amountMinor: 1 },
      { userId: "b", amountMinor: 0 },
      { userId: "c", amountMinor: 0 },
    ]);
  });

  it("follows the weights when they are not equal", () => {
    expect(
      allocate(100, [
        { userId: "a", weight: 2 },
        { userId: "b", weight: 1 },
      ])
    ).toEqual([
      { userId: "a", amountMinor: 67 },
      { userId: "b", amountMinor: 33 },
    ]);

    expect(
      allocateByShares(100, [
        { userId: "a", shares: 1 },
        { userId: "b", shares: 1 },
        { userId: "c", shares: 1 },
      ])
    ).toEqual([
      { userId: "a", amountMinor: 34 },
      { userId: "b", amountMinor: 33 },
      { userId: "c", amountMinor: 33 },
    ]);
  });

  it("gives a zero-weight participant nothing, even when units are left over", () => {
    expect(
      allocate(11, [
        { userId: "a", weight: 1 },
        { userId: "b", weight: 1 },
        { userId: "c", weight: 0 },
      ])
    ).toEqual([
      { userId: "a", amountMinor: 6 },
      { userId: "b", amountMinor: 5 },
      { userId: "c", amountMinor: 0 },
    ]);
  });
});

describe("the tie-break is deterministic", () => {
  it("gives a tied unit to the lowest user id", () => {
    // Three equal shares of 10: the leftover unit must land on "b", the lowest of m/b/z. If the
    // ordering were reversed, or localeCompare with a different collation were used, this fails.
    expect(allocateEqually(10, ["m", "b", "z"])).toEqual([
      { userId: "m", amountMinor: 3 },
      { userId: "b", amountMinor: 4 },
      { userId: "z", amountMinor: 3 },
    ]);
  });

  it("orders by code unit, so case does not depend on the locale", () => {
    expect(allocateEqually(10, ["a", "B"])).toEqual([
      { userId: "a", amountMinor: 5 },
      { userId: "B", amountMinor: 5 },
    ]);

    // "B" (0x42) sorts before "a" (0x61) by code unit; a locale collation would put "a" first.
    expect(allocateEqually(1, ["a", "B"])).toEqual([
      { userId: "a", amountMinor: 0 },
      { userId: "B", amountMinor: 1 },
    ]);
  });

  it("does not depend on the order the participants arrive in", () => {
    const ids = ["zoe", "adam", "mira", "ben"];
    const forwards = allocateEqually(1001, ids);
    const backwards = allocateEqually(1001, [...ids].reverse());

    const byId = (shares: { userId: string; amountMinor: number }[]) =>
      Object.fromEntries(shares.map((share) => [share.userId, share.amountMinor]));

    expect(byId(forwards)).toEqual(byId(backwards));
  });

  it("keeps the sum exact across a sweep of totals, weights and sizes", () => {
    // Deterministic pseudo-random sweep: same cases on every run, wide enough to hit the awkward
    // remainders, the single participant and the zero-weight rows.
    let seed = 20261212;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };

    for (let round = 0; round < 300; round += 1) {
      const size = 1 + Math.floor(next() * 6);
      const participants = Array.from({ length: size }, (_, index) => ({
        userId: `u${String.fromCharCode(97 + Math.floor(next() * 26))}${index}`,
        weight: Math.floor(next() * 4),
      }));

      if (participants.every((participant) => participant.weight === 0)) {
        participants[0].weight = 1;
      }

      const total = Math.floor(next() * 200000) - 100000;
      const shares = allocate(total, participants);

      expect(sumMinor(shares.map((share) => share.amountMinor))).toBe(total);

      // And no participant is more than one unit away from their exact share.
      const totalWeight = participants.reduce((sum, participant) => sum + participant.weight, 0);
      shares.forEach((share, index) => {
        const weight = participants[index].weight;
        const exact = (total * weight) / totalWeight;
        expect(Math.abs(share.amountMinor - exact)).toBeLessThan(1);
      });
    }
  });
});

describe("allocation refuses inputs it cannot split honestly", () => {
  it("rejects no participants, duplicates, and unusable weights", () => {
    expect(errorCode(() => allocateEqually(100, []))).toBe("invalid_participants");
    expect(
      errorCode(() =>
        allocateEqually(100, ["a", "a"])
      )
    ).toBe("duplicate_participant");
    expect(
      errorCode(() => allocate(100, [{ userId: "a", weight: -1 }, { userId: "b", weight: 1 }]))
    ).toBe("invalid_weight");
    expect(
      errorCode(() => allocate(100, [{ userId: "a", weight: 1.5 }]))
    ).toBe("invalid_weight");
    expect(
      errorCode(() => allocate(100, [{ userId: "a", weight: 0 }]))
    ).toBe("invalid_weight");
    expect(errorCode(() => allocateEqually(1.5, ["a"]))).toBe("invalid_total");
  });
});

describe("percentages", () => {
  it("reads a stored percentage as basis points", () => {
    expect(percentToBasisPoints("33.33")).toBe(3333);
    expect(percentToBasisPoints("100")).toBe(10000);
    expect(percentToBasisPoints("0.5")).toBe(50);
    expect(percentToBasisPoints(50)).toBe(5000);
    expect(errorCode(() => percentToBasisPoints("100.01"))).toBe("invalid_percentage");
    expect(errorCode(() => percentToBasisPoints("-1"))).toBe("invalid_percentage");
    expect(errorCode(() => percentToBasisPoints("abc"))).toBe("invalid_percentage");
  });

  it("allocates by percentages that total exactly 100", () => {
    expect(
      allocateByPercentages(100, [
        { userId: "a", basisPoints: 3333 },
        { userId: "b", basisPoints: 3333 },
        { userId: "c", basisPoints: 3334 },
      ])
    ).toEqual([
      { userId: "a", amountMinor: 33 },
      { userId: "b", amountMinor: 33 },
      { userId: "c", amountMinor: 34 },
    ]);
  });

  it("refuses percentages that do not total 100, with no tolerance", () => {
    expect(
      errorCode(() =>
        allocateByPercentages(100, [
          { userId: "a", basisPoints: 3333 },
          { userId: "b", basisPoints: 3333 },
          { userId: "c", basisPoints: 3333 },
        ])
      )
    ).toBe("percentage_total");
  });
});

describe("compare and exact-total check", () => {
  it("compares in minor units", () => {
    expect(compareMinor(100, 100)).toBe(0);
    expect(compareMinor(99, 100)).toBe(-1);
    expect(compareMinor(101, 100)).toBe(1);
    expect(compareMinor(-100, -101)).toBe(1);
  });

  it("passes an exact split and fails one that is off by a cent", () => {
    const shares = allocateEqually(100, ["a", "b", "c"]);
    expect(() => assertExactTotal(shares, 100)).not.toThrow();
    expect(errorCode(() => assertExactTotal(shares, 101))).toBe("invalid_total");
    expect(
      errorCode(() =>
        assertExactTotal(
          [
            { userId: "a", amountMinor: 50 },
            { userId: "b", amountMinor: 49 },
          ],
          100
        )
      )
    ).toBe("invalid_total");
  });
});
