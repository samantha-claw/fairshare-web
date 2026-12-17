// @vitest-environment node
// #112 slice 2: the headline balances used to add every group's net_balance together, whatever
// currency each group held. These pin the per-currency subtotals LEAD ruled for: exact minor units,
// one entry per currency, a single-currency user unaffected, and an unreadable row counted rather
// than guessed at.
import { describe, expect, it } from "vitest";
import { balanceTotalsByCurrency, hasMixedCurrencies } from "@/lib/currency-totals";

const row = (currency: string, net_balance: number) => ({ currency, net_balance });

describe("#112 headline balances are subtotalled per currency", () => {
  it("keeps a single-currency user's numbers exactly as they were", () => {
    const totals = balanceTotalsByCurrency([
      row("EGP", 100.5),
      row("EGP", -40.25),
      row("EGP", 0.25),
    ]);

    expect(totals.owedToMe).toEqual([{ currency: "EGP", minor: 10075 }]);
    expect(totals.iOwe).toEqual([{ currency: "EGP", minor: 4025 }]);
    expect(totals.net).toEqual([{ currency: "EGP", minor: 6050 }]);
    expect(hasMixedCurrencies(totals)).toBe(false);
  });

  it("does not add one currency to another", () => {
    const totals = balanceTotalsByCurrency([
      row("EGP", 500),
      row("USD", 120),
      row("KWD", -1.5),
    ]);

    // The old code produced 620 as a single number and labelled it with one currency.
    expect(totals.owedToMe).toEqual([
      { currency: "EGP", minor: 50000 },
      { currency: "USD", minor: 12000 },
    ]);
    expect(totals.iOwe).toEqual([{ currency: "KWD", minor: 1500 }]);
    expect(totals.net).toEqual([
      { currency: "EGP", minor: 50000 },
      { currency: "USD", minor: 12000 },
      { currency: "KWD", minor: -1500 },
    ]);
    expect(hasMixedCurrencies(totals)).toBe(true);
  });

  it("uses each currency's own exponent", () => {
    const totals = balanceTotalsByCurrency([row("JPY", 1000), row("KWD", 1.234)]);

    expect(totals.owedToMe).toEqual([
      { currency: "JPY", minor: 1000 },
      { currency: "KWD", minor: 1234 },
    ]);
  });

  it("is exact where adding the floats is not", () => {
    const rows = [row("USD", 0.1), row("USD", 0.2)];
    expect(0.1 + 0.2).not.toBe(0.3);

    const totals = balanceTotalsByCurrency(rows);
    expect(totals.owedToMe).toEqual([{ currency: "USD", minor: 30 }]);
  });

  it("counts a balance it cannot read instead of folding a guess into the total", () => {
    const totals = balanceTotalsByCurrency([row("JPY", 1000), row("JPY", 2000.5)]);

    expect(totals.owedToMe).toEqual([{ currency: "JPY", minor: 1000 }]);
    expect(totals.skipped).toBe(1);
  });

  it("drops a currency whose net subtotal is zero, but still reports both sides separately", () => {
    const totals = balanceTotalsByCurrency([row("USD", 10), row("USD", -10)]);

    // Two groups, one each way: the user is owed 10 in one and owes 10 in the other, which is not the
    // same as owing nothing, so only the signed net collapses.
    expect(totals.owedToMe).toEqual([{ currency: "USD", minor: 1000 }]);
    expect(totals.iOwe).toEqual([{ currency: "USD", minor: 1000 }]);
    expect(totals.net).toEqual([]);
    expect(hasMixedCurrencies(totals)).toBe(false);
  });

  it("counts a currency on the other side when deciding whether the figures are mixed", () => {
    // One currency owed, a different one owing: a per-side check called this "not mixed", and the
    // split bar then divided piastres by cents.
    const totals = balanceTotalsByCurrency([row("EGP", 500), row("USD", -20)]);

    expect(totals.owedToMe).toEqual([{ currency: "EGP", minor: 50000 }]);
    expect(totals.iOwe).toEqual([{ currency: "USD", minor: 2000 }]);
    expect(hasMixedCurrencies(totals)).toBe(true);
  });

  it("orders the rows by size so the largest currency reads first", () => {
    const totals = balanceTotalsByCurrency([row("USD", 5), row("EGP", 500), row("KWD", 50)]);

    expect(totals.owedToMe.map((entry) => entry.currency)).toEqual(["EGP", "KWD", "USD"]);
  });
});
