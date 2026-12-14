// #182 — the split selector built money and percentage strings with `toFixed` and string
// concatenation, so it hardcoded two decimals, never localised the digits and glued the symbol to the
// number. These pin the three helpers the component now renders through, against the behaviour that
// was wrong: currency precision, and the locale's own percent and digits.
import { describe, expect, it } from "vitest";
import { currencySymbol, moneyText, percentText } from "@/app/[locale]/dashboard/groups/[id]/_components/split-selector";
import { formatMoney, toMinorUnits } from "@/lib/money";

describe("#182 split selector money text", () => {
  it("uses the currency's own precision rather than always two decimals", () => {
    // `toFixed(2)` printed 1234.00 for yen and 1.234 for a three-decimal currency.
    expect(moneyText(1234, "JPY", "en-US")).toBe(formatMoney(toMinorUnits(1234, "JPY"), "JPY", "en-US"));
    expect(moneyText(1234, "JPY", "en-US")).not.toContain(".00");
    expect(moneyText(12.5, "EUR", "en-US")).toBe(formatMoney(toMinorUnits(12.5, "EUR"), "EUR", "en-US"));
  });

  it("separates the symbol from the amount instead of gluing it on", () => {
    const text = moneyText(12.5, "EUR", "en-US");
    expect(text).not.toBe("EUR12.50");
    expect(text).toContain("12.50");
    expect(text).toContain("€");
  });

  it("lets the locale place the currency, instead of gluing a code to the number", () => {
    // Node's ICU for "ar" writes Latin digits with bidi marks rather than Arabic-Indic ones, so this
    // asserts placement and marks, not digit shapes: the digits are a separate convention question.
    const arabic = moneyText(12.5, "EUR", "ar");
    const english = moneyText(12.5, "EUR", "en-US");
    expect(arabic).not.toBe(english);
    expect(arabic).toContain("€");
    expect(/[\u200e\u200f]/.test(arabic), `expected a bidi mark in ${arabic}`).toBe(true);
    // The old shape was the code glued to a toFixed string.
    expect(arabic).not.toBe("EUR 12.50");
    expect(arabic).not.toBe("EUR12.50");
  });

  it("writes percentages through the locale rather than gluing a sign onto a toFixed string", () => {
    const arabic = percentText(12.5, "ar");
    // Intl wraps the sign in directional marks for Arabic, so it is not the plain "12.5%" the old
    // concatenation produced.
    expect(arabic).not.toBe("12.5%");
    expect(arabic).toContain("%");
    expect(/[\u200e\u200f]/.test(arabic), `expected a bidi mark in ${arabic}`).toBe(true);
    expect(percentText(12.5, "en-US")).toContain("12.5%");
  });

  it("takes the input prefix from the currency, not from a hardcoded dollar sign", () => {
    expect(currencySymbol("EUR", "en-US")).toBe("€");
    expect(currencySymbol("USD", "en-US")).toBe("$");
  });
});
