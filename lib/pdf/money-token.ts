// Money for the PDF, from exact minor units.
//
// Two things were wrong before #112 slice 2: the digits were hardcoded to two, so a JPY report printed
// decimals that cannot exist and a KWD report rounded, and the value was a float the screen had added
// up. The digits now come from the currency, and the caller passes minor units.
//
// The locale stays LTR for Arabic because React-PDF mangles the bidi controls in Arabic Intl output.
import { formatMoney, toMinorUnitsOrNull } from "@/lib/money";

/** Minor units as PDF money: the currency's own exponent, in an LTR locale. */
export function formatPdfAmount(minor: number, currency: string, locale: string): string {
  return formatMoney(minor, currency, locale === "ar" ? "en-US" : locale);
}

/**
 * One stored amount as PDF money, or a dash when it cannot be read exactly.
 *
 * A dash rather than a rounded number: a value more precise than the currency holds is not an amount
 * of that currency, and a report is the last place to invent one.
 */
export function formatPdfStoredAmount(
  amount: number | string | null | undefined,
  currency: string,
  locale: string
): string {
  const minor = toMinorUnitsOrNull(amount, currency);
  return minor === null ? "\u2014" : formatPdfAmount(minor, currency, locale);
}
