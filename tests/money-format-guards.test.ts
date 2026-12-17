// @vitest-environment node
// Three money-display defects from the backend audit, all in the path a user acts on:
//   #39  a non-ISO currency code reached Intl.NumberFormat and threw, taking the page with it
//
// #61's guard lived in formatSignedCurrency, which #112 deleted with the last of its callers; the
// sign is applied by the cards themselves now.
// Both are display bugs with data behind them, so each is pinned at the value the user would see.
import { describe, expect, it } from "vitest";
import { formatStoredAmount } from "@/lib/money";
import { createGroupSchema, groupSettingsSchema } from "@/lib/validations";

describe("#39 a bad currency code cannot throw out of the formatter", () => {
  it("falls back to USD instead of throwing RangeError", () => {
    // This is what a stored "ABC" row did to the dashboard, the group page and the PDF.
    expect(() => formatStoredAmount(5, "ABC")).not.toThrow();
    expect(formatStoredAmount(5, "ABC")).toBe("$5.00");
    expect(formatStoredAmount(5, "ZZZ")).toBe("$5.00");
    // A code that is not three letters at all throws a RangeError out of Intl; it reads as USD too.
    expect(() => formatStoredAmount(5, "AB")).not.toThrow();
    expect(formatStoredAmount(5, "AB")).toBe("$5.00");
  });

  it("still formats a real code normally", () => {
    expect(formatStoredAmount(5, "EUR")).toContain("5.00");
    expect(formatStoredAmount(5, "EGP")).toContain("5.00");
  });

  it("refuses a code that is not ISO 4217 at the schema", () => {
    const base = { name: "Trip" };
    expect(createGroupSchema.safeParse({ ...base, currency: "USD" }).success).toBe(true);
    expect(createGroupSchema.safeParse({ ...base, currency: "jpy" }).success).toBe(true);
    expect(createGroupSchema.safeParse({ ...base, currency: "ABC" }).success).toBe(false);
    expect(groupSettingsSchema.safeParse({ ...base, currency: "ZZZ" }).success).toBe(false);
  });
});
