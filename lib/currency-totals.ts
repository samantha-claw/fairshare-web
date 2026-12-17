/**
 * #112 slice 2: headline balances, one subtotal per currency.
 *
 * The dashboard's "you are owed" and "you owe" cards, and the three profile stats, used to add every
 * group's `net_balance` together. Each group carries its own currency, so for a user with groups in
 * two currencies that sum added one currency to another and labelled the result with a single code.
 *
 * LEAD's ruling on #112 (option 1): per-currency subtotals, no conversion and no invented primary
 * currency. A single-currency user gets exactly the number they get today; a multi-currency user gets
 * one row per currency. The arithmetic is in integer minor units, so nothing is rounded on the way.
 */
import { MoneyError, currencyExponent, toMinorUnits } from "@/lib/money";

/** One currency's subtotal, in that currency's minor units. */
export type CurrencyMinor = {
  currency: string;
  minor: number;
};

export type BalanceTotals = {
  /** Positive balances, one entry per currency. */
  owedToMe: CurrencyMinor[];
  /** Absolute value of the negative balances, one entry per currency. */
  iOwe: CurrencyMinor[];
  /** Signed net per currency, the difference of the two above within each currency. */
  net: CurrencyMinor[];
  /** Rows left out because their balance could not be read exactly. */
  skipped: number;
};

type BalanceRow = { net_balance: number | string; currency: string };

/**
 * Descending by size, then by code, so the order is stable between renders.
 *
 * Size is compared in major units rather than minor ones, because minor units of different currencies
 * are not comparable: 1234 KWD fils is 1.234 dinar while 1000 JPY is 1000 yen. The division here is
 * for ordering only and never reaches a formatted amount.
 */
function sortTotals(totals: Map<string, number>): CurrencyMinor[] {
  const major = (entry: { currency: string; minor: number }) =>
    Math.abs(entry.minor) / 10 ** currencyExponent(entry.currency);
  return [...totals.entries()]
    .filter(([, minor]) => minor !== 0)
    .map(([currency, minor]) => ({ currency, minor }))
    .sort((a, b) => major(b) - major(a) || a.currency.localeCompare(b.currency));
}

/**
 * Group per-currency balances into the three subtotal lists.
 *
 * A row whose balance cannot be read exactly is counted and left out rather than guessed at, the same
 * rule the analysis screen follows: the number a screen shows is either exact or visibly absent.
 */
export function balanceTotalsByCurrency(rows: readonly BalanceRow[]): BalanceTotals {
  const owedToMe = new Map<string, number>();
  const iOwe = new Map<string, number>();
  const net = new Map<string, number>();
  let skipped = 0;

  const add = (totals: Map<string, number>, currency: string, minor: number) => {
    totals.set(currency, (totals.get(currency) ?? 0) + minor);
  };

  for (const row of rows) {
    let minor: number;
    try {
      minor = toMinorUnits(row.net_balance, row.currency);
    } catch (error) {
      if (error instanceof MoneyError) {
        skipped += 1;
        continue;
      }
      throw error;
    }
    const currency = row.currency.trim().toUpperCase();
    add(net, currency, minor);
    if (minor > 0) add(owedToMe, currency, minor);
    else if (minor < 0) add(iOwe, currency, Math.abs(minor));
  }

  return {
    owedToMe: sortTotals(owedToMe),
    iOwe: sortTotals(iOwe),
    net: sortTotals(net),
    skipped,
  };
}

/**
 * Whether a card has to show subtotal rows rather than one number.
 *
 * It counts distinct currencies across **both** sides. Testing each side separately missed the case
 * that matters most: a user owed 500 EGP by one group and owing 20 USD to another has one entry on
 * each side, so a per-side check says "not mixed" and the split bar ends up dividing piastres by
 * cents. One currency anywhere else is enough for the figures to be incomparable.
 */
export function hasMixedCurrencies(totals: BalanceTotals): boolean {
  const currencies = new Set(
    [...totals.owedToMe, ...totals.iOwe].map((entry) => entry.currency)
  );
  return currencies.size > 1;
}
