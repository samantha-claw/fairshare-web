// @vitest-environment node
// #578: the group description bound is written once in SQL and once in the app, and nothing else can
// read both at once. This file is where they are held equal, the job
// tests/currency-allow-list-sql-parity.test.ts does for the currency list.
//
// It also pins the two properties of the migration that the SQL suite cannot see from the app side:
// the bound is a ceiling and not a floor (`<=`, so 500 is legal and 501 is not), and the pre-flight
// guard raises rather than rewriting anyone's text. The behavioural half lives in
// supabase/tests/group_description_length.sql, which stores 500, refuses 501, and runs the guard
// against a violating row with the constraint dropped; this file makes sure that file still exists and
// still tests both sides of the boundary.
//
// A text assertion is weaker than an execution, and it is here for the reason the currency parity test
// gives: the Test job has no PostgreSQL, so a test that needed one would not run here at all. The
// Migrations job executes the SQL.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const MIGRATIONS = join(ROOT, "supabase/migrations");
const ROLLBACK = join(ROOT, "supabase/rollback");
const SQL_TEST = join(ROOT, "supabase/tests/group_description_length.sql");
const VALIDATIONS = join(ROOT, "lib/validations.ts");
const CREATE_FORM = join(ROOT, "app/[locale]/dashboard/groups/new/page.tsx");

const migrationFile = readdirSync(MIGRATIONS)
  .filter((name) => name.endsWith("_group_description_length.sql"))
  .sort()
  .pop();

if (!migrationFile) throw new Error("no *_group_description_length.sql migration found");

const migrationPath = join(MIGRATIONS, migrationFile);
const migration = readFileSync(migrationPath, "utf8");

/** The SQL with `--` comments removed, so prose about truncation cannot satisfy or defeat an assertion. */
const code = (sql: string) =>
  sql
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");

const migrationCode = code(migration);

/** A numeric constant exported from lib/validations.ts. */
function exportedConstant(name: string): number {
  const source = readFileSync(VALIDATIONS, "utf8");
  const found = source.match(new RegExp(`export const ${name}\\s*=\\s*(\\d+)`));
  if (!found) throw new Error(`no ${name} exported from lib/validations.ts`);
  return Number(found[1]);
}

function descriptionBoundInSchema(): number {
  const source = readFileSync(VALIDATIONS, "utf8");
  const schema = source.match(/export const createGroupSchema = z\.object\(\{([\s\S]*?)\n\}\);/);
  if (!schema) throw new Error("createGroupSchema not found in lib/validations.ts");
  // #635: the bound is a named constant now, so accept either form and resolve a name through the file.
  const bound = schema[1].match(/description:\s*z\s*\.string\(\)[\s\S]*?\.max\(\s*([A-Za-z_][A-Za-z0-9_]*|\d+)/);
  if (!bound) throw new Error("no description bound found in createGroupSchema");
  return /^\d+$/.test(bound[1]) ? Number(bound[1]) : exportedConstant(bound[1]);
}

/** The description textarea's own source, from its id to its closing tag. */
function descriptionFieldInForm(): string {
  const source = readFileSync(CREATE_FORM, "utf8");
  const start = source.indexOf('id="group-description"');
  if (start < 0) throw new Error("no #group-description field in the create form");
  const end = source.indexOf("</textarea>", start);
  return source.slice(start, end < 0 ? source.length : end);
}

/** The counter above the description field: what it counts with, and the constant it counts to. */
function descriptionCounterInForm(): { counts: string; bound: string; trimmed: boolean } {
  const source = readFileSync(CREATE_FORM, "utf8");
  const counter = source.match(
    /\{([A-Za-z_][A-Za-z0-9_]*)\(g\.description(\.trim\(\))?\)\}\/\{([A-Za-z_][A-Za-z0-9_]*)\}/
  );
  if (!counter) throw new Error("no description counter found in the create form");
  return { counts: counter[1], bound: counter[3], trimmed: Boolean(counter[2]) };
}

const bound = 500;

describe("#578 the description bound is the same number in the database and the app", () => {
  it("finds all three places, so a silent extraction failure cannot pass", () => {
    expect(migrationCode.length).toBeGreaterThan(0);
    expect(descriptionBoundInSchema()).toBeGreaterThan(0);
    expect(descriptionCounterInForm().bound).toBe("GROUP_DESCRIPTION_MAX_LENGTH");
  });

  it("holds the schema, the counter and the constraint equal", () => {
    expect(descriptionBoundInSchema(), `${VALIDATIONS} and the constraint disagree`).toBe(bound);
    expect(
      exportedConstant("GROUP_DESCRIPTION_MAX_LENGTH"),
      `${VALIDATIONS} and the constraint disagree`
    ).toBe(bound);
    const counter = descriptionCounterInForm();
    // #635: the counter counts characters the way `char_length` does - code points - so the number it
    // shows is the number the function will accept or refuse. It read `.length` before, which is UTF-16
    // units, and reported the limit at half the length for anything outside the basic plane.
    expect(counter.counts).toBe("countCharacters");
    // #649: the counter measures the trimmed value, like `char_length` on the `btrim`ed column.
    expect(counter.trimmed, "the description counter counts the untrimmed value again").toBe(true);
    expect(migrationCode).toContain(`char_length(description) <= ${bound}`);
  });

  // #635: the field carried `maxLength={500}`, and an HTML maxlength is counted in UTF-16 code units -
  // 500 of them is 250 astral characters. So the browser refused text the function accepts, at the same
  // point the counter beside it read 500/500. No attribute can express a code-point bound, so the one on
  // the field is a paste guard and has to stay above the worst case for a legal value: 500 code points
  // is at most 1000 units, and anything at or below that would refuse a legal value again.
  it("caps the field with the guard derived from the constant, not a literal", () => {
    const cap = descriptionFieldInForm().match(/maxLength=\{([^}]+)\}/);
    expect(cap, "the field needs a paste guard").not.toBeNull();
    // #643 follow-up: the number is derived, so it cannot drift away from the bound the way a second
    // literal could. `tests/paste-guard.test.ts` holds the guard itself above the worst case.
    expect(cap![1]).toBe("pasteGuard(GROUP_DESCRIPTION_MAX_LENGTH)");
  });

  it("uses a ceiling, not a strict inequality, so exactly 500 stays legal", () => {
    expect(migrationCode).toContain(`<= ${bound}`);
    expect(migrationCode).not.toMatch(new RegExp(`char_length\\(description\\)\\s*<\\s*${bound}`));
  });

  it("tolerates a NULL description, so a group without one is still storable", () => {
    expect(migrationCode).toContain("description IS NULL OR");
  });

  it("adds the constraint NOT VALID and then validates it as its own step", () => {
    expect(migrationCode).toMatch(/ADD CONSTRAINT group_description_length[\s\S]*NOT VALID/);
    expect(migrationCode).toContain("VALIDATE CONSTRAINT group_description_length");
  });
});

describe("#578 the migration refuses rather than rewriting anyone's text", () => {
  it("raises when a row is already over the bound", () => {
    expect(migrationCode).toContain("already hold a description longer than 500 characters");
    expect(migrationCode).toMatch(/IF v_too_long > 0 THEN[\s\S]*RAISE EXCEPTION/);
  });

  it("never truncates or rewrites the column on the way", () => {
    expect(migrationCode).not.toMatch(/left\s*\(\s*description/i);
    expect(migrationCode).not.toMatch(/substr\s*\(\s*description/i);
    expect(migrationCode).not.toMatch(/UPDATE\s+public\.groups/i);
    expect(migrationCode).not.toMatch(/UPDATE\s+groups/i);
  });

  it("gives the writer its own refusal instead of leaving the CHECK to raise", () => {
    expect(migrationCode).toContain("Group description is too long.");
    expect(migrationCode).toMatch(/CREATE OR REPLACE FUNCTION public\.create_group\(/);
  });
});

describe("#578 the rollback and the behavioural test are really there", () => {
  it("pairs the migration with a rollback that drops the constraint", () => {
    const rollbackPath = join(ROLLBACK, migrationFile.replace(/\.sql$/, ".rollback.sql"));
    expect(existsSync(rollbackPath), `missing ${rollbackPath}`).toBe(true);
    const rollback = code(readFileSync(rollbackPath, "utf8"));
    expect(rollback).toContain("DROP CONSTRAINT IF EXISTS group_description_length");
    expect(rollback).toMatch(/CREATE OR REPLACE FUNCTION public\.create_group\(/);
  });

  it("keeps a SQL test that covers both sides of the boundary", () => {
    expect(existsSync(SQL_TEST), `missing ${SQL_TEST}`).toBe(true);
    const sql = readFileSync(SQL_TEST, "utf8");
    expect(sql, "the SQL test must store exactly 500 characters").toMatch(/repeat\('x',\s*500\)/);
    expect(sql, "the SQL test must refuse 501 characters").toMatch(/repeat\('x',\s*501\)/);
    expect(sql, "the SQL test must run the migration's guard").toContain("already hold a description longer than 500 characters");
  });
});
