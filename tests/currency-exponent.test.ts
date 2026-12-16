// @vitest-environment node
// #112 slice 1: formatCurrency hardcoded two fraction digits, so a currency with no minor unit and
// one with three both rendered with two. 1234 JPY printed as yen-1,234.00, which cannot exist, and
// 1234 KWD as KWD 1,234.00, which is a rounded, wrong amount. The digits now come from lib/money's
// currency exponent, which is the same source RFC #1 names.
import { describe, expect, it } from "vitest";
import { formatCurrency } from "@/lib/utils";

describe("#112 the formatter respects each currency's exponent", () => {
  it("renders JPY with no decimals", () => {
    expect(formatCurrency(1234, "JPY")).toBe("\u00a51,234");
    expect(formatCurrency(1234, "JPY")).not.toContain(".00");
  });

  it("renders KWD with three decimals", () => {
    // Intl separates the code from the amount with U+00A0; normalise it rather than depending on it.
    const plain = (value: string) => value.replace(/\u00a0/g, " ");
    expect(plain(formatCurrency(1234, "KWD"))).toBe("KWD 1,234.000");
    expect(plain(formatCurrency(1.5, "KWD"))).toBe("KWD 1.500");
  });

  it("keeps USD at two", () => {
    expect(formatCurrency(1234.5, "USD")).toBe("$1,234.50");
    expect(formatCurrency(5, "USD")).toBe("$5.00");
  });

  it("rounds a computed amount once, at display, rather than printing the float artifact", () => {
    // 0.1 + 0.2 is 0.30000000000000004. This is the bridge slice 2 removes, pinned here so it cannot
    // silently become the rule: the value is rounded to the currency's exponent, not to the float.
    expect(formatCurrency(0.1 + 0.2, "USD")).toBe("$0.30");
    expect(formatCurrency(1234.567, "USD")).toBe("$1,234.57");
  });

  it("still refuses nothing rather than printing a currency that does not exist", () => {
    // The #39 behaviour has to survive the delegation.
    expect(formatCurrency(5, "ABC")).toBe("$5.00");
  });
});
