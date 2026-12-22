// @vitest-environment node
// #299/#301: one number, one file. `lib/money-scale.json` is the single literal that says how many
// decimals the money columns store; `STORED_AMOUNT_SCALE` imports it, and the Migrations job reads the
// same file with jq and passes it to `supabase/tests/money_scale_columns.sql`, which asks the
// catalogue what the columns really are.
//
// The schema claim is the database's (that file, run against the real chain). This one only guards the
// wiring: that the app reads the shared file instead of holding a second literal, because a second
// literal is how the two drift apart.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import moneyScale from "@/lib/money-scale.json";
import { STORED_AMOUNT_SCALE } from "@/lib/amount-input";

const ROOT = process.cwd();

describe("#299 the stored amount scale is one number, read from one file", () => {
  it("is the number in lib/money-scale.json", () => {
    expect(STORED_AMOUNT_SCALE).toBe(moneyScale.storedAmountScale);
  });

  it("is a whole number of decimals, not a placeholder", () => {
    expect(Number.isInteger(moneyScale.storedAmountScale)).toBe(true);
    expect(moneyScale.storedAmountScale).toBeGreaterThanOrEqual(0);
    expect(moneyScale.storedAmountScale).toBeLessThanOrEqual(6);
  });

  it("is not also written as a literal in the app module", () => {
    const source = readFileSync(join(ROOT, "lib", "amount-input.ts"), "utf8");
    expect(source).toMatch(/export const STORED_AMOUNT_SCALE = moneyScale\.storedAmountScale;/);
    expect(source).not.toMatch(/STORED_AMOUNT_SCALE\s*=\s*\d/);
  });

  it("is passed to the SQL suite by the Migrations job, from the same file", () => {
    const ci = readFileSync(join(ROOT, ".github", "workflows", "ci.yml"), "utf8");
    expect(ci).toContain("jq -r .storedAmountScale lib/money-scale.json");
    expect(ci).toContain("-v stored_amount_scale=");
  });
});
