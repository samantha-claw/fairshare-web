import { describe, expect, it } from "vitest";
import { formatTransfer, payableAmount, toSimplifiedTransfers, transferBuckets } from "@/lib/settle-plan";

const row = (amount: number | string, currency: string, from_user = "alex", to_user = "sam") =>
  ({ from_user, to_user, amount, currency });

describe("server settlement plan", () => {
  it("preserves server rows, parties, order and the one-cent transfer", () => {
    const source = [row(1, "USD"), row(221, "USD", "jo"), row(1, "EUR"), row(2, "USD", "kim")];
    const plan = toSimplifiedTransfers(source);
    expect(plan).toEqual(source);
    expect(transferBuckets(plan)).toEqual([["USD", [plan[0], plan[1], plan[3]]], ["EUR", [plan[2]]]]);
    expect(formatTransfer(plan[0], "en-US")).toBe("$0.01");
    expect(formatTransfer(plan[2], "en-US")).toBe("€0.01");
  });
  it("decodes fixed hundredths before formatting in JPY, KWD and Arabic", () => {
    const [jpy, kwd, usd] = toSimplifiedTransfers([row(100000, "JPY"), row("123", "KWD"), row(123, "USD")]);
    expect(formatTransfer(jpy, "en-US")).toBe("¥1,000");
    expect(formatTransfer(kwd, "en-US")).toMatch(/^KWD\s1\.230$/);
    expect(formatTransfer(usd, "ar-EG")).toContain("١٫٢٣");
    expect(formatTransfer(usd, "ar-EG")).toContain("US$");
  });
  it("only allows payable exact amounts in the group's current currency", () => {
    const [usd, eur, fractionalYen, kwd] = toSimplifiedTransfers([row(1, "USD"), row(50, "EUR"), row(105, "JPY"), row(123, "KWD")]);
    expect(payableAmount(usd, "USD")).toBe(0.01);
    expect(payableAmount(eur, "USD")).toBeNull();
    expect(formatTransfer(fractionalYen, "en-US")).toBeNull();
    expect(payableAmount(fractionalYen, "JPY")).toBeNull();
    expect(payableAmount(kwd, "KWD")).toBe(1.23);
  });
  it("distinguishes an explicit empty result from a missing or invalid response", () => {
    expect(toSimplifiedTransfers([])).toEqual([]);
    for (const bad of [null, {}, [row(0, "USD")], [row(3.34, "USD")], [row("1e3", "USD")], [row("9007199254740992", "USD")]]) {
      expect(() => toSimplifiedTransfers(bad)).toThrow();
    }
  });
});
