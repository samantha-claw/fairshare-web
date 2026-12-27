// @vitest-environment node
// The ceiling and the decimals rule, checked as a change rather than as a summary of one.
//
// Three functions are replaced wholesale, which is where a "small" change quietly becomes a large one:
// a partial copy reverts every migration between the last definition and now. These tests read the
// migration and the file it restates, and prove each new body is the old one with the named edit and
// nothing else - no line removed, reordered or edited - so a reviewer does not have to hold two
// four-hundred-line functions in their head to know what moved.
//
// The behavioural half is `supabase/tests/expense_amount_cap.sql`, which pins what each bound does to a
// real row. This file pins the shape of the change and that the number here is the number the form uses.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

const BASELINE = "supabase/migrations/20261226020000_group_archive.sql";
const MIGRATION = "supabase/migrations/20261226050000_expense_amount_cap.sql";
const ROLLBACK = "supabase/rollback/20261226050000_expense_amount_cap.rollback.sql";

const baseline = read(BASELINE);
const migration = read(MIGRATION);
const rollback = read(ROLLBACK);

function bodyOf(sql: string, name: string): string {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  if (start < 0) throw new Error(`${name} is not defined in this file`);
  const end = sql.indexOf("$function$;", start) + "$function$;".length;
  return sql.slice(start, end);
}

/**
 * Walks `next` against `previous` and returns the lines `next` adds. Every previous line must appear, in
 * order, exactly once: a removed, reordered or edited line shows up as a mismatch here.
 */
function addedLines(previous: string, next: string): string[] {
  const prev = previous.split("\n");
  const added: string[] = [];
  let cursor = 0;
  for (const line of next.split("\n")) {
    if (cursor < prev.length && line === prev[cursor]) {
      cursor += 1;
    } else {
      added.push(line);
    }
  }
  expect(cursor, "every line of the previous body must survive, in order").toBe(prev.length);
  return added.filter((line) => line.trim() !== "");
}

const CEILING_ADDED = [
  "  -- The ceiling the form already enforces (`lib/validations.ts:250`, `.max(1_000_000)`): one number for",
  "  -- every currency, because the form's is one number for every currency, and a server bound stricter",
  "  -- than the form refuses values the product accepts. Same shape as the floor directly above - a plain",
  "  -- sentence, no ERRCODE - because `saveExpense` returns the database's own message to the caller",
  "  -- (`expense-actions.ts:70-83`), so the user reads this sentence rather than a generic failure.",
  "  IF _amount > 1000000 THEN",
  "    RAISE EXCEPTION 'Expense amount cannot be more than 1,000,000';",
  "  END IF;",
];

// The decimals rule as it stood, and the exact text this migration takes out before adding its own.
const OLD_DECIMALS = `
  IF _amount <> round(_amount, 2) THEN
    RAISE EXCEPTION 'The amount cannot have more than two decimals' USING ERRCODE = '22023';
  END IF;
`;

describe("the expense ceiling", () => {
  it("adds the check to add_expense_custom_split and touches nothing else", () => {
    const added = addedLines(
      bodyOf(baseline, "add_expense_custom_split"),
      bodyOf(migration, "add_expense_custom_split")
    );
    expect(added).toEqual(CEILING_ADDED);
  });

  it("adds the same check to edit_expense_custom_split and touches nothing else", () => {
    const added = addedLines(
      bodyOf(baseline, "edit_expense_custom_split"),
      bodyOf(migration, "edit_expense_custom_split")
    );
    expect(added).toEqual(CEILING_ADDED);
  });

  it("puts the check before the row is written, not after", () => {
    // A refusal that arrives after the insert is a rollback the caller cannot see; the sentence has to
    // come first, which means the check sits above the INSERT/UPDATE in each body.
    for (const name of ["add_expense_custom_split", "edit_expense_custom_split"]) {
      const body = bodyOf(migration, name);
      const check = body.indexOf("IF _amount > 1000000 THEN");
      const write = Math.min(
        ...["INSERT INTO public.expenses", "UPDATE public.expenses"]
          .map((needle) => body.indexOf(needle))
          .filter((index) => index >= 0)
      );
      expect(check, `${name}: the ceiling is missing`).toBeGreaterThan(-1);
      expect(check, `${name}: the ceiling comes after the write`).toBeLessThan(write);
    }
  });

  it("enforces the same number as the form", () => {
    // The whole reason the bound is 1,000,000 and not something stricter: the form's cap is the product's
    // answer, and a server bound below it refuses values the product accepts.
    const validations = read("lib/validations.ts");
    expect(validations).toContain(".max(1_000_000, \"Amount seems too large.\")");
    expect(migration).toContain("CHECK (amount <= 1000000)");
  });

  it("ships the constraint and its drop as a pair", () => {
    expect(migration).toContain("ADD CONSTRAINT expenses_amount_cap CHECK (amount <= 1000000);");
    expect(rollback).toContain("ALTER TABLE public.expenses DROP CONSTRAINT IF EXISTS expenses_amount_cap;");
  });
});

describe("the settlement decimals rule", () => {
  it("replaces the two-decimal rule with the currency's exponent and changes nothing else", () => {
    const previous = bodyOf(baseline, "create_settlement");
    expect(previous).toContain(OLD_DECIMALS);

    const added = addedLines(
      previous.replace(OLD_DECIMALS, ""),
      bodyOf(migration, "create_settlement")
    );

    expect(added).toEqual([
      "  -- The decimals rule is the currency's own exponent, which is what `settlements_amount_scale` enforces",
      "  -- on the stored row (`amount = trunc(amount, currency_exponent(currency))`). Two decimals was the",
      "  -- USD rule applied to every currency: it refused a legal three-decimal BHD or KWD settlement before",
      "  -- the row was built, while the column and the CHECK would have accepted it. The check sits here, not",
      "  -- with the floor, because the currency is only known after the lookup directly above.",
      "  IF _amount <> round(_amount, public.currency_exponent(v_currency)) THEN",
      "    RAISE EXCEPTION 'The amount cannot have more than % decimals in %',",
      "      public.currency_exponent(v_currency), v_currency USING ERRCODE = '22023';",
      "  END IF;",
    ]);
  });

  it("keeps the two-decimal rule out of the new body entirely", () => {
    expect(bodyOf(migration, "create_settlement")).not.toContain("round(_amount, 2)");
  });

  it("reads the exponent from the group's currency, which is only known after the lookup", () => {
    const body = bodyOf(migration, "create_settlement");
    const lookup = body.indexOf("SELECT gr.currency INTO v_currency FROM public.groups");
    const check = body.indexOf("IF _amount <> round(_amount, public.currency_exponent(v_currency)) THEN");
    expect(lookup).toBeGreaterThan(-1);
    expect(check).toBeGreaterThan(lookup);
    // No hard-coded exponent anywhere in the body: a literal here would pass a BHD test and refuse USD.
    expect(body).not.toMatch(/round\(_amount,\s*[0-9]\)/);
  });
});

describe("the pair, and the baseline it restates", () => {
  it("names the baseline it restates, so the claim can be checked", () => {
    expect(migration).toContain("20261226020000_group_archive.sql");
  });

  it("restores all three bodies byte-identically on rollback", () => {
    for (const name of ["add_expense_custom_split", "edit_expense_custom_split", "create_settlement"]) {
      expect(bodyOf(rollback, name), `${name} rollback body`).toBe(bodyOf(baseline, name));
    }
  });

  it("is the newest definition of each function in the chain", () => {
    // The claim the header makes, checked the way it was made: scan the migrations in version order and
    // take the last file that defines the name. If a later migration redefines one of these, this fails
    // and the restatement above stops being the whole story.
    const dir = resolve(process.cwd(), "supabase/migrations");
    const files = readdirSync(dir).filter((name) => name.endsWith(".sql")).sort();
    // `create_settlement` is restated once more by the settlement ceiling, which is part of the same PR
    // and is checked line by line in `tests/settlement-amount-cap.test.ts`. The other two stop here.
    const newest: Record<string, string> = {
      add_expense_custom_split: MIGRATION.split("/").pop()!,
      edit_expense_custom_split: MIGRATION.split("/").pop()!,
      create_settlement: "20261226060000_settlement_amount_cap.sql",
    };
    for (const [name, expected] of Object.entries(newest)) {
      const definers = files.filter((file) =>
        readFileSync(join(dir, file), "utf8").includes(`CREATE OR REPLACE FUNCTION public.${name}(`)
      );
      expect(definers[definers.length - 1], `${name} is redefined after this migration`).toBe(expected);
    }
  });

  it("does not create an index, so there is none to guard with IF NOT EXISTS", () => {
    expect(migration).not.toMatch(/CREATE\s+(UNIQUE\s+)?INDEX/i);
  });
});
