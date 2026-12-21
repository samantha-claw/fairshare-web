// The app's currency list: the codes the picker offers, and the only codes a group may be created
// or renamed with.
//
// WHY THIS IS PINNED RATHER THAN ASKED OF THE RUNTIME. `lib/money.ts` formats whatever
// `Intl.supportedValuesOf("currency")` carries, which is the executing engine's own ICU table: 162
// codes in Node 22, 159 in Chrome 159, and not the same set on every browser. The picker used to
// hardcode its twenty in the create hook while the create schema validated against the runtime's
// list, so the two could disagree and nothing ever compared them. A group holding a code its reader
// could not format was unopenable (#391). One list lives here; both ends validate against it.
//
// This list gates writes only. Rows already stored with a code outside it still render, because
// `formatMoney` formats whatever the runtime knows and degrades to the code itself when it does not.

export interface Currency {
  code: string;
  label: string;
  symbol: string;
  flag: string;
}

export const CURRENCIES: readonly Currency[] = [
  { code: "SDG", label: "Sudanese Pound", symbol: "ج.س", flag: "🇸🇩" },
  { code: "EGP", label: "Egyptian Pound", symbol: "ج.م", flag: "🇪🇬" },
  { code: "USD", label: "US Dollar", symbol: "$", flag: "🇺🇸" },
  { code: "EUR", label: "Euro", symbol: "€", flag: "🇪🇺" },
  { code: "GBP", label: "British Pound", symbol: "£", flag: "🇬🇧" },
  { code: "SAR", label: "Saudi Riyal", symbol: "ر.س", flag: "🇸🇦" },
  { code: "AED", label: "UAE Dirham", symbol: "د.إ", flag: "🇦🇪" },
  { code: "CAD", label: "Canadian Dollar", symbol: "C$", flag: "🇨🇦" },
  { code: "AUD", label: "Australian Dollar", symbol: "A$", flag: "🇦🇺" },
  { code: "JPY", label: "Japanese Yen", symbol: "¥", flag: "🇯🇵" },
  { code: "INR", label: "Indian Rupee", symbol: "₹", flag: "🇮🇳" },
  { code: "BRL", label: "Brazilian Real", symbol: "R$", flag: "🇧🇷" },
  { code: "MXN", label: "Mexican Peso", symbol: "Mex$", flag: "🇲🇽" },
  { code: "CHF", label: "Swiss Franc", symbol: "CHF", flag: "🇨🇭" },
  { code: "TRY", label: "Turkish Lira", symbol: "₺", flag: "🇹🇷" },
  { code: "KWD", label: "Kuwaiti Dinar", symbol: "د.ك", flag: "🇰🇼" },
  { code: "QAR", label: "Qatari Riyal", symbol: "ر.ق", flag: "🇶🇦" },
  { code: "OMR", label: "Omani Rial", symbol: "ر.ع", flag: "🇴🇲" },
  { code: "BHD", label: "Bahraini Dinar", symbol: "د.ب", flag: "🇧🇭" },
  { code: "JOD", label: "Jordanian Dinar", symbol: "د.ا", flag: "🇯🇴" },
];

export const CURRENCY_CODES: readonly string[] = CURRENCIES.map((currency) => currency.code);

const PINNED = new Set(CURRENCY_CODES);

/** True when the app offers this code and accepts it on a write. Case and surrounding space are ignored. */
export function isPinnedCurrency(code: string): boolean {
  return typeof code === "string" && PINNED.has(code.trim().toUpperCase());
}

/** The entry the picker shows for a code, falling back to the first one for anything it does not hold. */
export function currencyFor(code: string): Currency {
  const normalized = typeof code === "string" ? code.trim().toUpperCase() : "";
  return CURRENCIES.find((currency) => currency.code === normalized) ?? CURRENCIES[0];
}
