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
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../lib/currencies.ts", import.meta.url), "utf8");
const codes = [...source.matchAll(/\bcode:\s*"([A-Z]{3})"/g)].map((m) => m[1]);

if (codes.length === 0) {
  console.error("currency-exponents: no `code: \"XXX\"` entries found in lib/currencies.ts");
  process.exit(1);
}
if (new Set(codes).size !== codes.length) {
  console.error("currency-exponents: lib/currencies.ts lists a code twice");
  process.exit(1);
}

const pairs = codes.map((code) => {
  const exponent = new Intl.NumberFormat("en-US", { style: "currency", currency: code })
    .resolvedOptions().maximumFractionDigits;
  if (typeof exponent !== "number" || !Number.isInteger(exponent)) {
    console.error(`currency-exponents: Intl gave no exponent for ${code}`);
    process.exit(1);
  }
  return `${code}:${exponent}`;
});

console.log(pairs.join(","));
