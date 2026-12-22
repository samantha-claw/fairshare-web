// @vitest-environment node
// #432: `scripts/currency-exponents.mjs` reads `lib/currencies.ts` with a regex, because Node cannot
// import that file without a loader. A regex only sees the shapes it knows, so a currency written
// another way - single quotes, a different key, a value built from a constant - is silently not
// scanned, and if the database lacks it too then both sides of the parity agree while the picker
// offers one more. The app would offer a currency the database refuses and the file that exists to
// catch exactly that would stay green.
//
// This test calls the script's own exported reader rather than re-implementing the pattern: a test
// that copied the regex would agree with the bug it is meant to catch. It compares what the script
// sees against the picker's own exported list, so a shape the reader cannot see fails here.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CURRENCY_CODES } from "@/lib/currencies";
import { currencyExponentPairs, scannedCurrencyCodes } from "../scripts/currency-exponents.mjs";

const SOURCE = readFileSync(join(process.cwd(), "lib", "currencies.ts"), "utf8");

describe("#432 the currency scan sees every currency the picker offers", () => {
  it("scans exactly the picker's codes, in the picker's order", () => {
    expect(scannedCurrencyCodes(SOURCE)).toEqual([...CURRENCY_CODES]);
  });

  it("fails when a currency is written in a shape the scan cannot see", () => {
    // This is what the assertion above buys: an entry the reader misses has to break it. A code
    // written with single quotes is the cheapest example of a shape this regex does not match.
    const rewritten = SOURCE.replace('code: "USD"', "code: 'USD'");
    expect(rewritten).not.toBe(SOURCE);
    expect(scannedCurrencyCodes(rewritten)).not.toEqual([...CURRENCY_CODES]);
  });

  it("compares a non-empty, duplicate-free list", () => {
    // The script's own two guards, so a future reader cannot pass this file by finding nothing.
    const codes = scannedCurrencyCodes(SOURCE);
    expect(codes.length).toBeGreaterThan(0);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("prints an exponent for every code it scanned", () => {
    const pairs = currencyExponentPairs(scannedCurrencyCodes(SOURCE));
    expect(pairs).toHaveLength(CURRENCY_CODES.length);
    expect(pairs.every((pair: string) => /^[A-Z]{3}:\d+$/.test(pair))).toBe(true);
  });
});
