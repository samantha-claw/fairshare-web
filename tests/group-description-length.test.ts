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

function descriptionMaxInSchema(): number {
  const source = readFileSync(VALIDATIONS, "utf8");
  const schema = source.match(/export const createGroupSchema = z\.object\(\{([\s\S]*?)\n\}\);/);
  if (!schema) throw new Error("createGroupSchema not found in lib/validations.ts");
  const bound = schema[1].match(/description:\s*z\s*\.string\(\)\s*\.max\((\d+)/);
  if (!bound) throw new Error("no description bound found in createGroupSchema");
  return Number(bound[1]);
}

function descriptionMaxLengthInForm(): number {
  const source = readFileSync(CREATE_FORM, "utf8");
  const field = source.match(/id="group-description"[\s\S]{0,800}?maxLength=\{(\d+)\}/);
  if (!field) throw new Error("no maxLength found on the group-description textarea");
  return Number(field[1]);
}

const bound = 500;

describe("#578 the description bound is the same number in the database and the app", () => {
  it("finds all three places, so a silent extraction failure cannot pass", () => {
    expect(migrationCode.length).toBeGreaterThan(0);
    expect(descriptionMaxInSchema()).toBeGreaterThan(0);
    expect(descriptionMaxLengthInForm()).toBeGreaterThan(0);
  });

  it("holds the schema, the form and the constraint equal", () => {
    expect(descriptionMaxInSchema(), `${VALIDATIONS} and the constraint disagree`).toBe(bound);
    expect(descriptionMaxLengthInForm(), `${CREATE_FORM} and the constraint disagree`).toBe(bound);
    expect(migrationCode).toContain(`char_length(description) <= ${bound}`);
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
