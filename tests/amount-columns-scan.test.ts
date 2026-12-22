// @vitest-environment node
// The scanner in `tests/fixtures/amount-columns.ts` decides what every other assertion in
// `amount-scale-sql-parity.test.ts` is looking at, so it is tested against chains it will meet later
// rather than only against the repository as it stands today: a table renamed once and twice, a
// declaration written after a rename, a column dropped, a table dropped, the unquoted ALTER form, a
// CREATE TABLE with no schema qualifier, a bare `numeric`, a column of a type the reader does not know,
// and the amount variables inside a function body.
//
// Each case is a chain of migrations, oldest first, and the expectation is what is in force at the end.
import { describe, expect, it } from "vitest";
import { scaledNumericVariables, effectiveAmountColumns, unreadableCreates } from "./fixtures/amount-columns";

const migration = (file: string, sql: string) => ({ file, sql });

const table = (name: string, precision: number, scale: number) =>
  `CREATE TABLE public."${name}" (\n    "id" uuid NOT NULL,\n    "amount" numeric(${precision},${scale}) NOT NULL\n);\n`;

describe("the amount-column scanner follows the chain, not the first thing it sees", () => {
  it("carries a declaration through one rename", () => {
    const columns = effectiveAmountColumns([
      migration("001_baseline.sql", table("balances", 12, 2)),
      migration("002_retire.sql", `ALTER TABLE public.balances RENAME TO balances_archive;`),
    ]);

    expect([...columns.keys()]).toEqual(["balances_archive"]);
    expect(columns.get("balances_archive")).toEqual({
      file: "001_baseline.sql",
      precision: 12,
      scale: 2,
      unreadable: false,
    });
    expect(columns.has("balances")).toBe(false);
  });

  it("carries a declaration through two renames", () => {
    const columns = effectiveAmountColumns([
      migration("001_baseline.sql", table("balances", 12, 2)),
      migration("002_retire.sql", `ALTER TABLE public.balances RENAME TO balances_archive;`),
      migration("003_rename_again.sql", `ALTER TABLE public.balances_archive RENAME TO balances_frozen;`),
    ]);

    expect([...columns.keys()]).toEqual(["balances_frozen"]);
    expect(columns.get("balances_frozen")).toEqual({
      file: "001_baseline.sql",
      precision: 12,
      scale: 2,
      unreadable: false,
    });
    expect(columns.has("balances")).toBe(false);
    expect(columns.has("balances_archive")).toBe(false);
  });

  it("applies an unquoted ALTER COLUMN TYPE written after a rename", () => {
    // #416's own form: no quotes around the column name. A reader that only matches the quoted
    // CREATE TABLE form sees nothing here and certifies the old scale.
    const columns = effectiveAmountColumns([
      migration("001_baseline.sql", table("balances", 12, 2)),
      migration("002_retire.sql", `ALTER TABLE public.balances RENAME TO balances_archive;`),
      migration(
        "003_widen.sql",
        `ALTER TABLE public.balances_archive ALTER COLUMN amount TYPE numeric(14,4);`
      ),
    ]);

    expect([...columns.keys()]).toEqual(["balances_archive"]);
    expect(columns.get("balances_archive")).toEqual({
      file: "003_widen.sql",
      precision: 14,
      scale: 4,
      unreadable: false,
    });
  });

  it("reads an ALTER COLUMN written with SET DATA TYPE, and one with spaces inside the parens", () => {
    const columns = effectiveAmountColumns([
      migration("001_baseline.sql", table("expenses", 12, 2)),
      migration(
        "002_widen.sql",
        `ALTER TABLE public.expenses ALTER COLUMN "amount" SET DATA TYPE numeric( 14 , 4 );`
      ),
    ]);

    expect(columns.get("expenses")).toEqual({
      file: "002_widen.sql",
      precision: 14,
      scale: 4,
      unreadable: false,
    });
  });

  it("reports a bare numeric as unreadable rather than keeping the previous scale", () => {
    const columns = effectiveAmountColumns([
      migration("001_baseline.sql", table("expenses", 12, 2)),
      migration("002_any_scale.sql", `ALTER TABLE public.expenses ALTER COLUMN amount TYPE numeric;`),
    ]);

    const column = columns.get("expenses");
    expect(column?.unreadable).toBe(true);
    expect(column?.file).toBe("002_any_scale.sql");
  });

  it("reports a bare numeric in a CREATE TABLE as unreadable too", () => {
    const columns = effectiveAmountColumns([
      migration(
        "001_baseline.sql",
        `CREATE TABLE public."settlements" (\n    "amount" numeric NOT NULL\n);\n`
      ),
    ]);

    expect(columns.get("settlements")?.unreadable).toBe(true);
  });

  it("reads a CREATE TABLE that does not qualify the table with public.", () => {
    // The style the first reader missed entirely: no schema qualifier, so a new money column written
    // this way would have been invisible and everything would have stayed green.
    const columns = effectiveAmountColumns([
      migration("001_baseline.sql", table("expenses", 12, 2)),
      migration("002_new_table.sql", `CREATE TABLE "refunds" (\n    "amount" numeric(14,4) NOT NULL\n);\n`),
      migration(
        "003_another.sql",
        `CREATE TABLE IF NOT EXISTS refund_lines (\n    amount numeric(14,4) NOT NULL\n);\n`
      ),
    ]);

    expect(columns.get("refunds")?.scale).toBe(4);
    expect(columns.get("refund_lines")?.scale).toBe(4);
  });

  it("reports a CREATE TABLE amount column of a type it does not understand", () => {
    const odd = `CREATE TABLE public."refunds" (\n    "amount" bigint NOT NULL\n);\n`;
    const columns = effectiveAmountColumns([migration("001_odd.sql", odd)]);

    expect(columns.get("refunds")?.unreadable).toBe(true);
    expect(unreadableCreates([migration("001_odd.sql", odd)])).toEqual([
      { file: "001_odd.sql", table: "refunds" },
    ]);
  });

  it("understands every amount CREATE TABLE it is given, or says which ones it does not", () => {
    const known = [
      migration("001_a.sql", table("expenses", 12, 2)),
      migration("002_b.sql", `CREATE TABLE "refunds" (\n    amount numeric(14,4)\n);\n`),
    ];
    expect(unreadableCreates(known)).toEqual([]);
  });

  it("finds every scaled numeric variable in the newest body of a function, and ignores casts", () => {
    const body = (decl: string) =>
      `CREATE OR REPLACE FUNCTION public.split_sum() RETURNS void AS $$\nDECLARE\n  ${decl}\nBEGIN\n  RETURN;\nEND;\n$$ LANGUAGE plpgsql;\n`;

    const older = migration("001_old.sql", body("v_amount numeric(12,2);"));
    const newer = migration("002_new.sql", body("v_amount numeric(14,4);"));
    const cast = migration(
      "003_cast.sql",
      `CREATE OR REPLACE FUNCTION public.other() RETURNS void AS $$\nBEGIN\n  PERFORM 1::numeric(12,2);\n  PERFORM CAST(1 AS numeric(12,2));\nEND;\n$$ LANGUAGE plpgsql;\n`
    );

    // The newest definition of the function wins: the old 12,2 body is not reported.
    expect(scaledNumericVariables([older, newer])).toEqual([
      { file: "002_new.sql", function: "split_sum", name: "v_amount", precision: 14, scale: 4 },
    ]);
    // Neither spelling of a cast is a declaration.
    expect(scaledNumericVariables([cast])).toEqual([]);
  });

  it("finds a return type that rounds a money sum on the way out", () => {
    // `RETURNS numeric(12,2)` rounds the same way a narrow variable does, and nothing else can see it:
    // pg_proc does not keep the typmod of a return type, so the SQL guard answers `numeric` for it.
    const fn = (returns: string) =>
      `CREATE OR REPLACE FUNCTION public.split_sum() RETURNS ${returns}\nLANGUAGE plpgsql\nAS $$\nDECLARE\n  v_amount numeric(14,4);\nBEGIN\n  RETURN NULL;\nEND;\n$$;\n`;

    expect(scaledNumericVariables([migration("001_narrow_return.sql", fn("numeric(12,2)"))])).toEqual([
      { file: "001_narrow_return.sql", function: "split_sum", name: "RETURNS", precision: 12, scale: 2 },
      { file: "001_narrow_return.sql", function: "split_sum", name: "v_amount", precision: 14, scale: 4 },
    ]);
    // A return type with no scale holds any scale, and `RETURNS trigger` is not a numeric at all.
    expect(scaledNumericVariables([migration("002_wide.sql", fn("numeric"))])).toEqual([
      { file: "002_wide.sql", function: "split_sum", name: "v_amount", precision: 14, scale: 4 },
    ]);
    expect(scaledNumericVariables([migration("003_trigger.sql", fn("trigger"))])).toEqual([
      { file: "003_trigger.sql", function: "split_sum", name: "v_amount", precision: 14, scale: 4 },
    ]);
  });

  it("finds a narrow variable whose name says nothing about amounts", () => {
    // The case a name filter missed: `v_split_total numeric(12,2)` is the second variable the split-sum
    // invariant declares, and it holds a money sum without `amount` anywhere in its name.
    const body = (decl: string) =>
      `CREATE OR REPLACE FUNCTION public.split_sum() RETURNS void AS $$\nDECLARE\n  ${decl}\nBEGIN\n  RETURN;\nEND;\n$$ LANGUAGE plpgsql;\n`;

    expect(scaledNumericVariables([migration("001_split.sql", body("v_split_total numeric(12,2);"))])).toEqual([
      { file: "001_split.sql", function: "split_sum", name: "v_split_total", precision: 12, scale: 2 },
    ]);
    // And a variable that is not money at all is reported too: that is the price of not trusting names,
    // and it is the caller's job to decide, not the reader's.
    expect(scaledNumericVariables([migration("002_rate.sql", body("v_rate numeric(5,2);"))])).toEqual([
      { file: "002_rate.sql", function: "split_sum", name: "v_rate", precision: 5, scale: 2 },
    ]);
  });

  it("forgets a column that was dropped, and does not fall back to the baseline", () => {
    const columns = effectiveAmountColumns([
      migration("001_baseline.sql", table("expenses", 12, 2)),
      migration("002_no_amount.sql", `ALTER TABLE public.expenses DROP COLUMN amount;`),
    ]);

    expect(columns.has("expenses")).toBe(false);
  });

  it("forgets a table that was dropped, and keeps the others", () => {
    const columns = effectiveAmountColumns([
      migration("001_baseline.sql", table("expenses", 12, 2) + table("balances", 12, 2)),
      migration("002_drop.sql", `DROP TABLE IF EXISTS public.balances;`),
    ]);

    expect([...columns.keys()]).toEqual(["expenses"]);
  });

  it("takes the last declaration when one migration declares a column twice", () => {
    const columns = effectiveAmountColumns([
      migration(
        "001_both.sql",
        `ALTER TABLE public.settlements ALTER COLUMN amount TYPE numeric(14,4);\n` +
          `ALTER TABLE public.settlements ALTER COLUMN amount TYPE numeric(16,4);`
      ),
    ]);

    expect(columns.get("settlements")).toEqual({
      file: "001_both.sql",
      precision: 16,
      scale: 4,
      unreadable: false,
    });
  });

  it("picks up a table created after the baseline, with no rename involved", () => {
    const columns = effectiveAmountColumns([
      migration("001_baseline.sql", table("expenses", 12, 2)),
      migration("002_new.sql", table("expense_splits", 14, 4)),
    ]);

    expect(columns.get("expense_splits")?.scale).toBe(4);
    expect(columns.get("expenses")?.scale).toBe(2);
  });

  it("applies a rename and a declaration in the order they are written, not grouped by kind", () => {
    // The scanner collects each kind of statement separately; without ordering by position it would
    // apply the declaration to `b` before the rename carries `a` to `b`, and report the old scale.
    const columns = effectiveAmountColumns([
      migration("001_baseline.sql", table("a", 12, 2)),
      migration(
        "002_rename_then_widen.sql",
        `ALTER TABLE public.a RENAME TO b;\n` +
          `ALTER TABLE public.b ALTER COLUMN amount TYPE numeric(14,4);\n`
      ),
    ]);

    expect([...columns.keys()]).toEqual(["b"]);
    expect(columns.get("b")?.scale).toBe(4);
  });

  it("reads a declaration that carries a default, and one that carries no NOT NULL", () => {
    const columns = effectiveAmountColumns([
      migration(
        "001_forms.sql",
        `CREATE TABLE public."balances" (\n    "amount" numeric(12,2) DEFAULT 0 NOT NULL\n);\n` +
          `CREATE TABLE public."settlements" (\n    "amount" numeric(14,4)\n);\n`
      ),
    ]);

    expect(columns.get("balances")?.scale).toBe(2);
    expect(columns.get("settlements")?.scale).toBe(4);
  });

  it("keeps one entry when a rename lands on a name that already exists", () => {
    const columns = effectiveAmountColumns([
      migration("001_baseline.sql", table("balances", 12, 2) + table("balances_archive", 12, 2)),
      migration("002_rename.sql", `ALTER TABLE public.balances RENAME TO balances_archive;`),
    ]);

    expect([...columns.keys()]).toEqual(["balances_archive"]);
    expect(columns.get("balances_archive")?.scale).toBe(2);
  });

  it("tracks a column with no whitelist of known table names", () => {
    // Nothing here is one of the four tables this repository has today: a fifth money column added
    // later has to be picked up by the same code, not by a list somebody remembers to extend.
    const columns = effectiveAmountColumns([
      migration("001_baseline.sql", table("refunds", 12, 2)),
      migration("002_widen.sql", `ALTER TABLE public.refunds ALTER COLUMN amount TYPE numeric(14,4);`),
    ]);

    expect(columns.get("refunds")?.scale).toBe(4);
  });
});
