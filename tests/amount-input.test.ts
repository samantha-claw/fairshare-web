// @vitest-environment node
// #38: both money-entry forms read the typed string with parseFloat, which stops at the first
// character it cannot read. "12abc" was 12 and "1,50" - a comma decimal, the form this app's Arabic
// users type - was 1. A wrong amount becomes a wrong debt that nobody notices, so the parse is now
// strict and the caller has to say something to the user.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parseAmountInput } from "@/lib/amount-input";

describe("#38 the amount field reads the whole string or refuses it", () => {
  it("accepts a plain amount", () => {
    expect(parseAmountInput("12")).toBe(12);
    expect(parseAmountInput("12.5")).toBe(12.5);
    expect(parseAmountInput("12.50")).toBe(12.5);
    expect(parseAmountInput(" 12.50 ")).toBe(12.5);
    expect(parseAmountInput("0")).toBe(0);
  });

  it("reads a comma decimal as a decimal, not as a truncation", () => {
    expect(parseAmountInput("1,50")).toBe(1.5);
    expect(parseAmountInput("0,05")).toBe(0.05);
    expect(parseAmountInput("1234,99")).toBe(1234.99);
  });

  it("refuses trailing junk instead of stopping at it", () => {
    expect(parseAmountInput("12abc")).toBeNull();
    expect(parseAmountInput("12 34")).toBeNull();
    expect(parseAmountInput("$12")).toBeNull();
    expect(parseAmountInput("1.2.3")).toBeNull();
    expect(parseAmountInput("1,5,0")).toBeNull();
  });

  it("refuses more decimals than the database stores", () => {
    // The columns hold four as of #416, so three and four decimals are amounts and five is not.
    expect(parseAmountInput("1.234")).toBe(1.234);
    expect(parseAmountInput("1,234")).toBe(1.234);
    expect(parseAmountInput("1.2345")).toBe(1.2345);
    expect(parseAmountInput("1.23456")).toBeNull();
    expect(parseAmountInput("1,23456")).toBeNull();
  });

  it("refuses nothing at all rather than reading it as zero", () => {
    expect(parseAmountInput("")).toBeNull();
    expect(parseAmountInput("   ")).toBeNull();
    expect(parseAmountInput(null)).toBeNull();
    expect(parseAmountInput(undefined)).toBeNull();
  });

  it("is what both money forms use, so parseFloat cannot creep back in", () => {
    for (const file of [
      "hooks/group/use-group-expenses.ts",
      "hooks/group/use-group-settlements.ts",
    ]) {
      const source = fs.readFileSync(path.join(process.cwd(), file), "utf8");
      expect(source).not.toContain("parseFloat(");
      // #299: both forms now read the amount in the group's currency, which is the same strict reader
      // with the currency's precision - the guard follows the call site rather than the old name.
      expect(source).toContain("parseAmountForCurrency(");
    }
  });
});
