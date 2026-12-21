// @vitest-environment node
// #391 part 4: the currency allow-list is written once in the app and once in the database, and those
// two copies are the ones nothing else can compare. The SQL suite pins the database's function to the
// three constraints it feeds; it cannot see TypeScript, and the app's suite cannot see PostgreSQL.
// This file is the only place both are readable at once, so it is where the two lists are held equal -
// the same job tests/username-alphabet-sql-parity.test.ts does for the #382 alphabet.
//
// It reads the two files rather than importing them: the migration is SQL and the list is TypeScript,
// and a test that needed a database to compare two lists would not run in the Test job.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const APP_SOURCE = "lib/currencies.ts";
const MIGRATIONS = join(ROOT, "supabase/migrations");

function appCodes(): string[] {
  const source = readFileSync(join(ROOT, APP_SOURCE), "utf8");
  const codes = [...source.matchAll(/code:\s*"([A-Z]{3})"/g)].map((match) => match[1]);
  if (codes.length === 0) throw new Error(`no currency codes found in ${APP_SOURCE}`);
  return codes;
}

function sqlCodes(): { file: string; codes: string[] } {
  const file = readdirSync(MIGRATIONS)
    .filter((name) => name.endsWith("_currency_allow_list.sql"))
    .sort()
    .pop();
  if (!file) throw new Error("no *_currency_allow_list.sql migration found");

  const sql = readFileSync(join(MIGRATIONS, file), "utf8");
  // The list as written inside public.currency_code_supported: `ANY (ARRAY[...]::text[])`.
  const array = sql.match(/ANY \(ARRAY\[([^\]]+)\]::text\[\]\)/);
  if (!array) throw new Error(`no currency array found in ${file}`);
  const codes = [...array[1].matchAll(/'([A-Z]{3})'/g)].map((match) => match[1]);
  if (codes.length === 0) throw new Error(`the array in ${file} parsed to nothing`);
  return { file, codes };
}

describe("#391 part 4 the app and the database allow the same currencies", () => {
  it("finds both lists, so a silent extraction failure cannot pass", () => {
    expect(appCodes().length).toBeGreaterThan(0);
    expect(sqlCodes().codes.length).toBeGreaterThan(0);
  });

  it("holds the two lists equal", () => {
    const app = [...appCodes()].sort();
    const sql = sqlCodes();
    expect(
      [...sql.codes].sort(),
      `${sql.file} and ${APP_SOURCE} disagree - a currency added or removed in one needs the other, and a migration for the database side`
    ).toEqual(app);
  });

  it("has no duplicate codes on either side", () => {
    const app = appCodes();
    const sql = sqlCodes();
    expect(new Set(app).size, `${APP_SOURCE} lists a code twice`).toBe(app.length);
    expect(new Set(sql.codes).size, `${sql.file} lists a code twice`).toBe(sql.codes.length);
  });

  it("describes the list the app actually offers", () => {
    // The extraction above is only a regex; this is what makes the comparison mean something. The
    // picker's own list is the source, and it is what the schemas validate against.
    const codes = appCodes();
    expect(codes).toContain("SDG");
    expect(codes).toContain("EGP");
    expect(codes).toContain("KWD");
    expect(codes).not.toContain("SEK");
    expect(codes.every((code) => /^[A-Z]{3}$/.test(code))).toBe(true);
  });
});
