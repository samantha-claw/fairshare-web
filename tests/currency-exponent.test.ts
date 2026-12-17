// @vitest-environment node
// #112: the formatter used to hardcode two fraction digits, so a currency with no minor unit and one
// with three both rendered with two. 1234 JPY printed as yen-1,234.00, which cannot exist, and 1234
// KWD as KWD 1,234.00, which is a rounded, wrong amount. The digits come from lib/money's exponent,
// and after slice 2 the app formats through formatStoredAmount, so these are its guarantees.
import { describe, expect, it } from "vitest";
import { formatStoredAmount } from "@/lib/money";

describe("#112 the formatter respects each currency's exponent", () => {
  it("renders JPY with no decimals", () => {
    expect(formatStoredAmount(1234, "JPY")).toBe("\u00a51,234");
    expect(formatStoredAmount(1234, "JPY")).not.toContain(".00");
  });

  it("renders KWD with three decimals", () => {
    // Intl separates the code from the amount with U+00A0; normalise it rather than depending on it.
    const plain = (value: string) => value.replace(/\u00a0/g, " ");
    expect(plain(formatStoredAmount(1234, "KWD"))).toBe("KWD 1,234.000");
    expect(plain(formatStoredAmount(1.5, "KWD"))).toBe("KWD 1.500");
  });

  it("keeps USD at two", () => {
    expect(formatStoredAmount(1234.5, "USD")).toBe("$1,234.50");
    expect(formatStoredAmount(5, "USD")).toBe("$5.00");
  });

  it("refuses a value that is not an amount of the currency instead of rounding it into one", () => {
    // This is what #112 was filed about: 0.1 + 0.2 is 0.30000000000000004 and 1234.567 is not a USD
    // amount. The old formatter rounded both into a plausible number; a dash says the value is absent.
    expect(formatStoredAmount(0.1 + 0.2, "USD")).toBe("\u2014");
    expect(formatStoredAmount(1234.567, "USD")).toBe("\u2014");
    // A value that IS an amount of the currency still renders.
    expect(formatStoredAmount(1234.56, "USD")).toBe("$1,234.56");
  });

  it("still refuses nothing rather than printing a currency that does not exist", () => {
    // The #39 behaviour has to survive the delegation.
    expect(formatStoredAmount(5, "ABC")).toBe("$5.00");
  });
});

describe("#112 the Arabic shape holds, and a non-finite amount cannot take out a page", () => {
  // [API]'s review point: formatMoney assembles the amount and the currency from separate Intl
  // pieces rather than asking for one currency string, so the Arabic shape is not the en-US one and
  // has to be asserted. Arabic puts the currency after the amount and uses its own symbol.
  const plain = (value: string) => value.replace(/[\u200e\u200f\u061c]/g, "");

  it("renders an Arabic USD amount with the currency after it", () => {
    expect(plain(formatStoredAmount(1234.5, "USD", "ar"))).toBe("1,234.50\u00a0US$");
  });

  it("keeps the Arabic symbol and the exponent for KWD", () => {
    const rendered = plain(formatStoredAmount(1234, "KWD", "ar"));
    expect(rendered).toContain("\u062f.\u0643");
    expect(rendered).toContain("1,234.000");
  });

  it("renders one minus in Arabic too", () => {
    const rendered = plain(formatStoredAmount(-5, "USD", "ar"));
    expect(rendered.match(/-/g)).toHaveLength(1);
    expect(rendered).toContain("5.00");
  });

  it("returns a dash rather than throwing on a non-finite amount", () => {
    // A zero-length average is 0/0. toMinorUnits refuses NaN and the second attempt would throw out
    // of a function called during render, so the guard has to come before the conversion.
    expect(() => formatStoredAmount(NaN, "USD")).not.toThrow();
    expect(formatStoredAmount(NaN, "USD")).toBe("\u2014");
    expect(formatStoredAmount(Infinity, "USD")).toBe("\u2014");
    expect(formatStoredAmount(-Infinity, "JPY")).toBe("\u2014");
  });
});
