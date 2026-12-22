// @vitest-environment node
// #299/#301: how many decimals the app accepts is capped by how many the money columns store.
// `STORED_AMOUNT_SCALE` is that cap, and it is a fact about the schema rather than about money, so the
// two have to move together: raising the constant before the columns change would let the parser accept
// a value `numeric(12,2)` then rounds, which is the silent loss #301 describes, and changing the columns
// without the constant would leave a third decimal refused for a currency that has one.
//
// Bounded honestly: this reads the migration text, which is what a lane without database access can
// check. It cannot see the deployed column on Dev or Production.
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { STORED_AMOUNT_SCALE } from "@/lib/amount-input";

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");

/** Every `"amount" numeric(p,s)` in the chain, newest file last. */
function amountColumns(): { file: string; precision: number; scale: number }[] {
  const found: { file: string; precision: number; scale: number }[] = [];
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = readFileSync(join(MIGRATIONS, file), "utf8");
    for (const match of sql.matchAll(/"amount"\s+numeric\(\s*(\d+)\s*,\s*(\d+)\s*\)/g)) {
      found.push({ file, precision: Number(match[1]), scale: Number(match[2]) });
    }
  }
  return found;
}

describe("#299 the app's accepted precision matches what the columns store", () => {
  it("finds the money columns, so an empty result cannot pass this file", () => {
    const columns = amountColumns();
    expect(columns.length).toBeGreaterThanOrEqual(3);
  });

  it("accepts no more decimals than every money column can hold", () => {
    for (const column of amountColumns()) {
      expect(
        { file: column.file, scale: column.scale },
        `STORED_AMOUNT_SCALE is ${STORED_AMOUNT_SCALE} but ${column.file} stores numeric(${column.precision},${column.scale})`
      ).toEqual({ file: column.file, scale: STORED_AMOUNT_SCALE });
    }
  });

  it("accepts no fewer decimals than the columns can hold, which would refuse a value that fits", () => {
    for (const column of amountColumns()) {
      expect(column.scale).toBe(STORED_AMOUNT_SCALE);
    }
  });
});
