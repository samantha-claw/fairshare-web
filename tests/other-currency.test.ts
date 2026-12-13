import { describe, expect, it } from "vitest";
import { otherCurrencyBuckets } from "../lib/other-currency";
import type { GroupBalance } from "../types/dashboard";

const group = (over: Partial<GroupBalance> = {}): GroupBalance => ({
  group_id: "g1",
  group_name: "Trip",
  currency: "USD",
  net_balance: 0,
  owner_id: "u1",
  created_at: "2026-01-01T00:00:00Z",
  ...over,
});

describe("#144 other-currency balances", () => {
  it("reports nothing when no group carries another currency", () => {
    expect(otherCurrencyBuckets([group({ net_balance: 10 })])).toEqual([]);
    expect(otherCurrencyBuckets([])).toEqual([]);
  });

  it("surfaces a bucket that net_balance does not carry", () => {
    // The account reads as empty in group currency while holding 50 EUR: the case the issue describes.
    const buckets = otherCurrencyBuckets([
      group({ other_currency_balances: [{ currency: "EUR", net_balance: -50 }] }),
    ]);
    expect(buckets).toEqual([{ currency: "EUR", netBalance: -50 }]);
  });

  it("sums the same currency across groups, which is a valid sum", () => {
    const buckets = otherCurrencyBuckets([
      group({ group_id: "a", other_currency_balances: [{ currency: "EUR", net_balance: -50 }] }),
      group({ group_id: "b", other_currency_balances: [{ currency: "eur", net_balance: 20 }] }),
    ]);
    expect(buckets).toEqual([{ currency: "EUR", netBalance: -30 }]);
  });

  it("keeps currencies apart rather than totalling them", () => {
    const buckets = otherCurrencyBuckets([
      group({
        other_currency_balances: [
          { currency: "EUR", net_balance: 10 },
          { currency: "GBP", net_balance: 5 },
        ],
      }),
    ]);
    expect(buckets).toEqual([
      { currency: "EUR", netBalance: 10 },
      { currency: "GBP", netBalance: 5 },
    ]);
  });

  it("sorts the list by currency so the order does not depend on the payload", () => {
    // Insertion order is deliberately not alphabetical; without the sort this is ["USD", "GBP", "EUR"].
    const buckets = otherCurrencyBuckets([
      group({ group_id: "a", other_currency_balances: [{ currency: "usd", net_balance: 3 }] }),
      group({ group_id: "b", other_currency_balances: [{ currency: "GBP", net_balance: 2 }] }),
      group({ group_id: "c", other_currency_balances: [{ currency: "eur", net_balance: 1 }] }),
    ]);
    expect(buckets.map((b) => b.currency)).toEqual(["EUR", "GBP", "USD"]);
  });

  it("drops buckets that net to zero and rows it cannot read", () => {
    const buckets = otherCurrencyBuckets([
      group({
        other_currency_balances: [
          { currency: "EUR", net_balance: 25 },
          { currency: "EUR", net_balance: -25 },
          { currency: "", net_balance: 12 },
          { currency: "GBP", net_balance: Number.NaN },
          { currency: "JPY", net_balance: 0 },
        ],
      }),
    ]);
    expect(buckets).toEqual([]);
  });
});
