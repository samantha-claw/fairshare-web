// @vitest-environment node
// #299: `parseAmountInput` took two decimals for every currency, so a JPY group could be given
// `2000.50`. The schema stored it, the expense list rounded it to ¥2,001, and the analysis tab refused
// the row and left it out of the total - one stored row, two answers, and a debt that is not a whole
// number of yen.
//
// These assert the rule per currency, including the cap: a three-decimal currency is still refused its
// third decimal, because the column cannot hold it yet (#301) and accepting it would round silently.
import { describe, expect, it } from "vitest";
import {
  STORED_AMOUNT_SCALE,
  amountDecimalsFor,
  parseAmountForCurrency,
  parseAmountInput,
} from "@/lib/amount-input";
import { currencyExponent, supportedCurrencies } from "@/lib/money";

describe("#299 an amount's decimals are the currency's, not two for everything", () => {
  it("refuses a fractional yen", () => {
    // The row this would have created: 2000.5 yen, shown as ¥2,001 on one screen and as a dash on
    // another. A yen has no fraction, so this is not an amount at all.
    expect(parseAmountForCurrency("2000.50", "JPY")).toBeNull();
    expect(parseAmountForCurrency("2000.5", "JPY")).toBeNull();
    expect(parseAmountForCurrency("2000,50", "JPY")).toBeNull();
  });

  it("accepts a whole yen", () => {
    expect(parseAmountForCurrency("2000", "JPY")).toBe(2000);
    expect(parseAmountForCurrency("0", "JPY")).toBe(0);
  });

  it("leaves a two-decimal currency as it was", () => {
    expect(parseAmountForCurrency("12.34", "USD")).toBe(12.34);
    expect(parseAmountForCurrency("1,50", "EGP")).toBe(1.5);
    expect(parseAmountForCurrency("12.345", "USD")).toBeNull();
  });

  it("still refuses the third decimal of a three-decimal currency, because the column cannot hold it", () => {
    expect(currencyExponent("BHD")).toBe(3);
    expect(amountDecimalsFor("BHD")).toBe(STORED_AMOUNT_SCALE);
    expect(parseAmountForCurrency("1.23", "BHD")).toBe(1.23);
    expect(parseAmountForCurrency("1.234", "BHD")).toBeNull();
  });

  it("caps at the stored scale for every supported currency, and never above its exponent", () => {
    for (const currency of supportedCurrencies()) {
      const decimals = amountDecimalsFor(currency);
      expect(decimals).toBeLessThanOrEqual(STORED_AMOUNT_SCALE);
      expect(decimals).toBeLessThanOrEqual(currencyExponent(currency));
    }
  });

  it("keeps the stored scale for a code it cannot resolve, rather than throwing in a form handler", () => {
    expect(amountDecimalsFor("ZZZZ")).toBe(STORED_AMOUNT_SCALE);
    expect(amountDecimalsFor(null)).toBe(STORED_AMOUNT_SCALE);
    expect(parseAmountForCurrency("12.34", "ZZZZ")).toBe(12.34);
  });

  it("keeps the currency-blind reader's default, so a caller that passes no currency is unchanged", () => {
    expect(parseAmountInput("12.34")).toBe(12.34);
    expect(parseAmountInput("12.345")).toBeNull();
  });
});
