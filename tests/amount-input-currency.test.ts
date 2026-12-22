// @vitest-environment node
// #299: `parseAmountInput` took two decimals for every currency, so a JPY group could be given
// `2000.50`. The schema stored it, the expense list rounded it to ¥2,001, and the analysis tab refused
// the row and left it out of the total - one stored row, two answers, and a debt that is not a whole
// number of yen.
//
// These assert the rule per currency. The cap is what keeps the app from producing a value the columns
// would round silently (#301): it is 4, which is what `numeric(14,4)` holds as of #416, so a currency
// can be typed in full up to its own exponent - the widest this app allows is 3, BHD, JOD, KWD, LYD,
// OMR and TND - and the cap only bites for a currency with more decimals than the columns could store.
// CLF and UYW have an exponent of 4 but are not in `supportedValuesOf` here, so they never reach it.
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

  it("accepts a three-decimal currency in full, because the columns can now hold it", () => {
    expect(currencyExponent("BHD")).toBe(3);
    expect(amountDecimalsFor("BHD")).toBe(3);
    expect(parseAmountForCurrency("1.23", "BHD")).toBe(1.23);
    // #301's silent rounding: `numeric(12,2)` used to take this and store 1.23.
    expect(parseAmountForCurrency("1.234", "BHD")).toBe(1.234);
    // And the currency's own exponent is still the limit, not the stored scale.
    expect(parseAmountForCurrency("1.2345", "BHD")).toBeNull();
  });

  it("still caps at the stored scale for a currency with more decimals than the columns hold", () => {
    // No currency this app allows has more than three, so the cap is exercised through the reader's
    // own option: this is the guard, and it is the only place it can be shown to work.
    expect(parseAmountInput("1.23456")).toBeNull();
    expect(parseAmountInput("1.23456", { maxDecimals: STORED_AMOUNT_SCALE })).toBeNull();
    expect(parseAmountInput("1.2345", { maxDecimals: STORED_AMOUNT_SCALE })).toBe(1.2345);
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

  it("keeps the currency-blind reader's default at the stored scale", () => {
    expect(parseAmountInput("12.34")).toBe(12.34);
    // Unchanged for two decimals, and it now takes four because the columns hold four.
    expect(parseAmountInput("12.345")).toBe(12.345);
    expect(parseAmountInput("12.34567")).toBeNull();
  });
});
