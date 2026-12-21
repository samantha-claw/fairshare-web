// @vitest-environment node
// #382: the alphabet is written once in the app and once in the database, and those two copies are
// the ones nothing else can compare. The SQL suite pins the database's helper to the RPC it feeds; it
// cannot see TypeScript, and the app's suite cannot see PostgreSQL. This file is the only place both
// are readable at once, so it is where the two strings are held equal.
//
// It reads the two files rather than importing them: the migration is SQL and the constant is
// TypeScript, and a test that needed a database to compare two strings would not run in the Test job.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const APP_SOURCE = "lib/username-availability.ts";
const MIGRATIONS = join(ROOT, "supabase/migrations");

function appAlphabet(): string {
  const source = readFileSync(join(ROOT, APP_SOURCE), "utf8");
  const match = source.match(/USERNAME_CHARSET_CLASS\s*=\s*"([^"]+)"/);
  if (!match) throw new Error(`no USERNAME_CHARSET_CLASS in ${APP_SOURCE}`);
  return match[1];
}

function sqlAlphabet(): { file: string; alphabet: string } {
  const file = readdirSync(MIGRATIONS)
    .filter((name) => name.endsWith("_username_charset.sql"))
    .sort()
    .pop();
  if (!file) throw new Error("no *_username_charset.sql migration found");

  const sql = readFileSync(join(MIGRATIONS, file), "utf8");
  // The rule as written inside public.username_charset_ok: `SELECT p_value ~ '^[...]+$'`.
  const match = sql.match(/p_value\s*~\s*'\^\[([^\]]+)\]\+\\?\$'/);
  if (!match) throw new Error(`no alphabet found in ${file}`);
  return { file, alphabet: match[1] };
}

describe("#382 the app and the database spell the alphabet the same way", () => {
  it("finds both copies, so a silent extraction failure cannot pass", () => {
    expect(appAlphabet().length).toBeGreaterThan(0);
    expect(sqlAlphabet().alphabet.length).toBeGreaterThan(0);
  });

  it("holds the two character classes equal", () => {
    const app = appAlphabet();
    const sql = sqlAlphabet();
    expect(
      sql.alphabet,
      `${sql.file} and ${APP_SOURCE} disagree - an alphabet change needs a migration and a matching edit on both sides`
    ).toBe(app);
  });

  it("still describes the alphabet the app actually enforces", () => {
    // The constant is only a string; this is what makes the comparison above mean something.
    const app = appAlphabet();
    const pattern = new RegExp(`^[${app}]+$`);
    expect(pattern.test("khaled_1")).toBe(true);
    expect(pattern.test("Khaled")).toBe(false);
    expect(pattern.test("kha-led")).toBe(false);
  });
});
