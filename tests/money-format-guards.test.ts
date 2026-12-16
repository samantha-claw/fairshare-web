// @vitest-environment node
// Three money-display defects from the backend audit, all in the path a user acts on:
//   #61  formatSignedCurrency prefixed a second minus, so a negative read "−-$5.00"
//   #39  a non-ISO currency code reached Intl.NumberFormat and threw, taking the page with it
// Both are display bugs with data behind them, so each is pinned at the value the user would see.
import { describe, expect, it } from "vitest";
import { formatCurrency, formatSignedCurrency } from "@/lib/utils";
import { createGroupSchema, groupSettingsSchema } from "@/lib/validations";

describe("#61 formatSignedCurrency adds one sign", () => {
  it("renders a negative amount with a single minus", () => {
    const result = formatSignedCurrency(-5);
    expect(result.text).toBe("−$5.00");
    expect(result.sign).toBe("−");
    // The old output was "−-$5.00": U+2212 from the wrapper plus ASCII "-" from Intl.
    expect(result.text).not.toContain("--");
    expect(result.text.match(/[−-]/g)).toHaveLength(1);
  });

  it("keeps the positive and zero cases as they were", () => {
    expect(formatSignedCurrency(5).text).toBe("+$5.00");
    expect(formatSignedCurrency(0).text).toBe("$0.00");
    expect(formatSignedCurrency(0).sign).toBe("");
  });
});

describe("#39 a bad currency code cannot throw out of the formatter", () => {
  it("falls back to USD instead of throwing RangeError", () => {
    // This is what a stored "ABC" row did to the dashboard, the group page and the PDF.
    expect(() => formatCurrency(5, "ABC")).not.toThrow();
    expect(formatCurrency(5, "ABC")).toBe("$5.00");
    expect(formatCurrency(5, "ZZZ")).toBe("$5.00");
    // A code that is not three letters at all throws a RangeError out of Intl; it reads as USD too.
    expect(() => formatCurrency(5, "AB")).not.toThrow();
    expect(formatCurrency(5, "AB")).toBe("$5.00");
  });

  it("still formats a real code normally", () => {
    expect(formatCurrency(5, "EUR")).toContain("5.00");
    expect(formatCurrency(5, "EGP")).toContain("5.00");
  });

  it("refuses a code that is not ISO 4217 at the schema", () => {
    const base = { name: "Trip" };
    expect(createGroupSchema.safeParse({ ...base, currency: "USD" }).success).toBe(true);
    expect(createGroupSchema.safeParse({ ...base, currency: "jpy" }).success).toBe(true);
    expect(createGroupSchema.safeParse({ ...base, currency: "ABC" }).success).toBe(false);
    expect(groupSettingsSchema.safeParse({ ...base, currency: "ZZZ" }).success).toBe(false);
  });
});
