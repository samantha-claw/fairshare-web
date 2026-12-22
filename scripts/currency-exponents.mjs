// Prints the currencies the app offers with the number of decimals the app accepts for each, for the
// SQL parity test in `supabase/tests/currency_exponent_parity.sql`.
//
// #419: the database defines a currency's exponent in `public.currency_exponent()` and the app defines
// it again by asking `Intl.NumberFormat` (`lib/money.ts`). They agree today on every currency the app
// offers, and nothing keeps them agreeing - a currency added to the database's allow list without its
// exponent, or a Node upgrade that moves Intl's answer, diverges quietly until a user's save fails.
// This prints the app's side so the Migrations job can hand it to the SQL suite, the same way
// `lib/money-scale.json` is handed over as `stored_amount_scale`.
//
// The list is the currencies the app actually offers (`lib/currencies.ts`), not every code
// `Intl.supportedValuesOf("currency")` knows: the app deliberately offers twenty, and comparing the
// other hundred and sixty would fail on codes the product never shows.
//
// #432: this file reads TypeScript with a regex, because Node cannot import it without a loader. A
// regex can only see the shapes it knows, so a currency written another way - single quotes, a
// different key, a value built from a constant - is silently not scanned, and if the database lacks it
// too then both lists agree while the picker offers one more. `scannedCurrencyCodes` is exported so
// `tests/currency-scan-covers-picker.test.ts` can compare what this sees against the picker's own
// exported list. That test is the guard for this file; do not copy the pattern into it.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/**
 * The currency codes a source file's `code: "XXX"` entries expose to this reader.
 *
 * Exported so a test can call it rather than re-implementing the pattern: a test that copied the regex
 * would agree with the bug it is meant to catch.
 */
export function scannedCurrencyCodes(source) {
  return [...source.matchAll(/\bcode:\s*"([A-Z]{3})"/g)].map((m) => m[1]);
}

/** `CODE:exponent` for each code, or a thrown error naming the code Intl could not answer for. */
export function currencyExponentPairs(codes) {
  return codes.map((code) => {
    const exponent = new Intl.NumberFormat("en-US", { style: "currency", currency: code })
      .resolvedOptions().maximumFractionDigits;
    if (typeof exponent !== "number" || !Number.isInteger(exponent)) {
      throw new Error(`currency-exponents: Intl gave no exponent for ${code}`);
    }
    return `${code}:${exponent}`;
  });
}

function main() {
  const source = readFileSync(new URL("../lib/currencies.ts", import.meta.url), "utf8");
  const codes = scannedCurrencyCodes(source);

  if (codes.length === 0) {
    console.error('currency-exponents: no `code: "XXX"` entries found in lib/currencies.ts');
    process.exit(1);
  }
  if (new Set(codes).size !== codes.length) {
    console.error("currency-exponents: lib/currencies.ts lists a code twice");
    process.exit(1);
  }

  let pairs;
  try {
    pairs = currencyExponentPairs(codes);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }

  console.log(pairs.join(","));
}

// Only when run as a script: the test imports the two functions above and must not print or exit.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
