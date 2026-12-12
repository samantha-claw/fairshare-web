import { describe, expect, it } from "vitest";
import { bucketByCurrency, formatBalanceAmount } from "@/lib/currency-balances";

describe("currency balances", () => {
  it("preserves the same member in independent currency buckets without summing", () => {
    const usd = { user_id: "one", currency: "USD", net_balance: -0.01 };
    const eur = { user_id: "one", currency: "EUR", net_balance: 50 };
    const eur2 = { user_id: "two", currency: "EUR", net_balance: -50 };
    expect(bucketByCurrency([usd, eur, eur2])).toEqual([["USD", [usd]], ["EUR", [eur, eur2]]]);
    expect(formatBalanceAmount(usd.net_balance, usd.currency, "en-US")).toBe("-$0.01");
    expect(formatBalanceAmount(eur.net_balance, eur.currency, "en-US")).toBe("€50.00");
  });
  it("uses each currency's precision, including signs and Arabic digits", () => {
    expect(formatBalanceAmount(1234, "JPY", "en-US")).toBe("¥1,234");
    expect(formatBalanceAmount("1.23", "KWD", "en-US")).toMatch(/^KWD\s1\.230$/);
    const arabic = formatBalanceAmount(-0.01, "USD", "ar-EG");
    expect(arabic).toContain("٠٫٠١");
    expect(arabic).toContain("US$");
    expect(arabic).toContain("-");
  });
  it("does not invent an amount for unsupported codes or fractional legacy yen", () => {
    expect(formatBalanceAmount(1.05, "JPY", "en-US")).toBeNull();
    expect(formatBalanceAmount(1, "ZZZ", "en-US")).toBeNull();
  });
});
