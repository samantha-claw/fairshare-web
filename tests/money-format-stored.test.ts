// @vitest-environment node
// #112 slice 2 (safe half): a screen that shows one stored amount, or a balance the server computed,
// does not need a formatter that rounds a float. These assert the exponent comes from the currency
// and that a value which is not a real amount of that currency shows a dash rather than a number
// rounded into existence.
import { describe, expect, it } from "vitest";
import { formatStoredAmount } from "@/lib/money";

const plain = (value: string) => value.replace(/\u00a0/g, " ");

describe("#112 formatStoredAmount reads one exact amount", () => {
  it("keeps USD at two decimals, from a number or from the stored decimal text", () => {
    expect(formatStoredAmount(12.34, "USD")).toBe("$12.34");
    expect(formatStoredAmount("12.34", "USD")).toBe("$12.34");
  });

  it("refuses a float sum rather than rounding it, which is why the bridge still exists", () => {
    // 0.1 + 0.2 is 0.30000000000000004: not a USD amount. formatCurrency rounds it for the screens
    // that still add floats; this helper is for screens that have already been moved to minor units
    // and shows the dash, which is what makes a leftover float visible instead of plausible.
    expect(formatStoredAmount(0.1 + 0.2, "USD")).toBe("\u2014");
  });

  it("takes the digits from the currency", () => {
    expect(formatStoredAmount(1234, "JPY")).toBe("\u00a51,234");
    expect(formatStoredAmount(1234, "JPY")).not.toContain(".");
    expect(plain(formatStoredAmount(1.234, "KWD"))).toBe("KWD 1.234");
  });

  it("shows a dash for a value that is not an amount of that currency", () => {
    // JPY has no minor unit, so half a yen is not a yen amount.
    expect(formatStoredAmount(2000.5, "JPY")).toBe("\u2014");
    // 1.2345 USD is more precise than the currency holds.
    expect(formatStoredAmount(1.2345, "USD")).toBe("\u2014");
    expect(formatStoredAmount(null, "USD")).toBe("\u2014");
    expect(formatStoredAmount(undefined, "USD")).toBe("\u2014");
  });

  it("keeps a negative amount negative in the whole part", () => {
    // The bug this guards is the one lib/money's header records: -5 USD rendered as $0.05.
    expect(formatStoredAmount(-5, "USD")).toBe("-$5.00");
    expect(formatStoredAmount(-0.05, "USD")).toBe("-$0.05");
  });

  it("falls back to USD for a code that is not a currency, as the rest of the app does", () => {
    expect(formatStoredAmount(5, "ABC")).toBe("$5.00");
  });
});
