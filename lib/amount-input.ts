/**
 * #38: `parseFloat` stops at the first character it cannot read, so a typed "12abc" became 12 and
 * "1,50" - a comma decimal, which Arabic and most of Europe type - became 1. Both were accepted
 * silently, and a wrong amount becomes a wrong debt that nobody notices.
 *
 * This reads the whole string or refuses it, and it refuses a precision the currency cannot hold:
 * `2000.50` is not an amount in yen, and a row like that used to be stored and then read as ¥2,001 on
 * one screen and as nothing at all on another (#299). The number of decimals a currency has comes from
 * Intl, through `lib/money.ts`, and never from a hardcoded number - with one exception below, which is
 * a fact about the schema rather than about money.
 */
import { currencyExponent } from "@/lib/money";

/**
 * The scale the money columns actually store: `expenses.amount`, `expense_splits.amount`,
 * `settlements.amount` and `balances_archive.amount` are all `numeric(14,4)` as of
 * `20261221230000_money_scale_by_currency` (#416).
 *
 * This is a fact about the database, not about money, so it moves only when the columns do, and
 * `tests/amount-scale-sql-parity.test.ts` fails if one moves without the other.
 *
 * At 4 the cap does not bind for any currency this app allows: the widest exponent among the codes
 * `Intl.supportedValuesOf("currency")` lists here is 3 (BHD, JOD, KWD, LYD, OMR, TND), so those can now
 * be typed in full where `numeric(12,2)` used to round them silently (#301). CLF and UYW resolve to 4
 * through `Intl.NumberFormat` but are not in that list, so `currencyExponent` refuses them and they
 * never reach this cap; if a runtime does list them, 4 is exactly their exponent and the cap binds at
 * equality. The cap stays because it is the guard, not the limit: a currency with more decimals than
 * the columns can hold is refused rather than rounded.
 */
import moneyScale from "@/lib/money-scale.json";

export const STORED_AMOUNT_SCALE = moneyScale.storedAmountScale;

/**
 * How many decimals an amount in this currency may carry: the currency's own exponent, capped by what
 * the columns can store. An unknown or missing code keeps the stored scale rather than throwing - this
 * runs inside a form handler, and a form must not fail because a group carries a code Intl does not
 * know.
 */
export function amountDecimalsFor(currency: string | null | undefined): number {
  if (!currency) return STORED_AMOUNT_SCALE;
  try {
    return Math.min(currencyExponent(currency), STORED_AMOUNT_SCALE);
  } catch {
    return STORED_AMOUNT_SCALE;
  }
}

function patternFor(maxDecimals: number): RegExp {
  return maxDecimals > 0 ? new RegExp(`^\\d+(?:[.,]\\d{1,${maxDecimals}})?$`) : /^\d+$/;
}

export interface ParseAmountOptions {
  /** Decimals to accept. Defaults to the scale the columns store. */
  maxDecimals?: number;
}

/**
 * Read a typed amount, or null. The separator may be a point or a comma, and the value may carry no
 * more decimals than `maxDecimals`.
 */
export function parseAmountInput(
  raw: string | null | undefined,
  { maxDecimals = STORED_AMOUNT_SCALE }: ParseAmountOptions = {}
): number | null {
  const trimmed = (raw ?? "").trim();
  if (!patternFor(Math.max(0, Math.trunc(maxDecimals))).test(trimmed)) return null;
  const value = Number(trimmed.replace(",", "."));
  return Number.isFinite(value) ? value : null;
}

/**
 * Read a typed amount in a given currency: the same read, with the currency's precision.
 *
 * `parseAmountInput` alone is what allowed a JPY group to be given `2000.50`: it accepted two decimals
 * for every currency. This is the form-side half of #299 - the app stops producing a row the schema
 * then stores and the screens disagree about.
 */
export function parseAmountForCurrency(
  raw: string | null | undefined,
  currency: string | null | undefined
): number | null {
  return parseAmountInput(raw, { maxDecimals: amountDecimalsFor(currency) });
}
