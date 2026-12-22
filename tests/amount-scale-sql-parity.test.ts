// @vitest-environment node
// #299/#301: how many decimals the app accepts is capped by how many the money columns store.
// `STORED_AMOUNT_SCALE` is that cap, and it is a fact about the schema rather than about money, so the
// two have to move together: raising the constant before the columns change would let the parser accept
// a value `numeric(12,2)` then rounds, which is the silent loss #301 describes, and changing the columns
// without the constant would leave a fourth decimal refused for a currency that has one.
//
// Bounded honestly: this reads the migration text, which is what a lane without database access can
// check. It cannot see the deployed column on Dev or Production.
//
// The chain has to be read as a chain. `tests/fixtures/amount-columns.ts` walks it - declarations,
// renames, dropped columns and tables, in file order - and `tests/amount-columns-scan.test.ts` tests
// that walk against chains this repository will meet later. Here the same reader is pointed at the real
// migrations, and the assertions below are what a wrong reader has to fail.
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { STORED_AMOUNT_SCALE } from "@/lib/amount-input";
import { scaledNumericVariables, effectiveAmountColumns, unreadableCreates } from "./fixtures/amount-columns";

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");

/** The chain, oldest first, as the readers want it. */
function chain(): { file: string; sql: string }[] {
  return readdirSync(MIGRATIONS)
    .filter((file) => file.endsWith(".sql"))
    .sort()
    .map((file) => ({ file, sql: readFileSync(join(MIGRATIONS, file), "utf8") }));
}

describe("#299 the app's accepted precision matches what the columns store", () => {
  it("finds every live money column, so an empty result cannot pass this file", () => {
    const columns = effectiveAmountColumns(chain());
    // The four tables that hold a stored amount today, named so a renamed or dropped table fails
    // loudly rather than quietly shrinking the set this file checks.
    for (const table of ["expenses", "expense_splits", "settlements", "balances_archive"]) {
      expect(columns.get(table), `no amount column found for ${table}`).toBeDefined();
    }
    // And the retired name is not still being counted: it was renamed, not dropped.
    expect(columns.has("balances")).toBe(false);
  });

  it("understands every CREATE TABLE that declares an amount column", () => {
    // A money column written in a style this reader does not match would vanish from every assertion
    // below, and the file would certify a claim it never checked.
    expect(unreadableCreates(chain())).toEqual([]);
  });

  it("reads every declaration it needs, rather than skipping one it cannot", () => {
    // Fail closed: a column declared as a bare `numeric`, or in a form nobody parsed, has no scale
    // anybody can check, so this cannot pass by treating it as "nothing to see".
    for (const [table, column] of effectiveAmountColumns(chain())) {
      expect(
        column.unreadable,
        `${column.file} declares ${table}.amount without a scale this reader can read`
      ).toBe(false);
    }
  });

  it("accepts no more and no fewer decimals than every money column can hold", () => {
    for (const [table, column] of effectiveAmountColumns(chain())) {
      expect(
        { file: column.file, table, scale: column.scale },
        `STORED_AMOUNT_SCALE is ${STORED_AMOUNT_SCALE} but ${column.file} leaves ${table}.amount as numeric(${column.precision},${column.scale})`
      ).toEqual({ file: column.file, table, scale: STORED_AMOUNT_SCALE });
    }
  });

  it("keeps ten integer digits, so widening the scale does not narrow the amounts", () => {
    // `numeric(12,2)` held ten integer digits; a scale change that kept the precision at 12 would cut
    // that to eight and refuse amounts the app accepts today.
    for (const [table, column] of effectiveAmountColumns(chain())) {
      expect(
        column.precision - column.scale,
        `${table}.amount has fewer than ten integer digits`
      ).toBeGreaterThanOrEqual(10);
    }
  });

  it("lets no function declare a scaled numeric narrower than the money columns store", () => {
    // The same defect one layer up: `v_amount numeric(12,2)` inside a function rounds a fourth decimal
    // away with no column and no error involved. This is what would have caught the split-sum invariant
    // on #416. A variable declared with no scale holds any scale and is fine, so only scaled
    // declarations are checked.
    //
    // The variable's name is not part of the test. Filtering on names containing `amount` missed
    // `v_split_total numeric(12,2)`, which is the second variable the same invariant declares, and the
    // guard has to hold for a variable nobody has named yet.
    const variables = scaledNumericVariables(chain());
    expect(variables.length, "no scaled numeric variables were found, so this proves nothing").toBeGreaterThan(0);
    for (const variable of variables) {
      expect(
        variable.scale,
        `${variable.file} declares ${variable.name} numeric(${variable.precision},${variable.scale}) in ${variable.function}(), narrower than STORED_AMOUNT_SCALE ${STORED_AMOUNT_SCALE} (a non-money scaled numeric counts too: declare it unscaled, or say in the function why it needs a scale)`
      ).toBeGreaterThanOrEqual(STORED_AMOUNT_SCALE);
    }
  });
});
