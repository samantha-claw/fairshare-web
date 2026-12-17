// #310: a migration could merge without a rollback and no job noticed.
//
// `supabase/migrations/` and `supabase/rollback/` correspond exactly, one `.rollback.sql` per
// migration, but nothing enforced it. #307 added a migration with no rollback and six green checks,
// and the file appeared only because a reviewer asked for it.
//
// These tests do two things: they pin the comparison itself on fixtures, so a broken comparison fails
// here rather than passing over a clean tree, and they run it against the real directories. The last
// test pins the wiring, because a check that no CI job runs is the gap this issue is about.
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  MIGRATIONS_DIR,
  MIGRATION_SUFFIX,
  ROLLBACK_DIR,
  ROLLBACK_SUFFIX,
  describeProblems,
  rollbackNameFor,
  rollbackProblems,
} from "../scripts/migration-rollback-pairs.mjs";

const files = (dir: string) =>
  readdirSync(join(process.cwd(), dir))
    .filter((name) => statSync(join(process.cwd(), dir, name)).isFile())
    .sort();

const migrations = files(MIGRATIONS_DIR).filter((name) => name.endsWith(MIGRATION_SUFFIX));
const rollbacks = files(ROLLBACK_DIR);

describe("#310 the comparison itself", () => {
  it("names the rollback a migration is expected to have", () => {
    expect(rollbackNameFor("20261217063000_dashboard_expense_group_currency.sql")).toBe(
      "20261217063000_dashboard_expense_group_currency.rollback.sql"
    );
  });

  it("passes a tree where every migration is paired", () => {
    const paired = rollbackProblems(["a.sql", "b.sql"], ["a.rollback.sql", "b.rollback.sql"]);
    expect(paired).toEqual({ missing: [], orphaned: [] });
    expect(describeProblems(paired)).toBeNull();
  });

  it("catches the migration #307 nearly merged, which had no rollback", () => {
    const problems = rollbackProblems(
      ["20261217063000_dashboard_expense_group_currency.sql"],
      []
    );
    expect(problems.missing).toEqual(["20261217063000_dashboard_expense_group_currency.sql"]);
    // The message has to name the file that is missing, or the failure is a puzzle.
    expect(describeProblems(problems)).toContain(
      "supabase/rollback/20261217063000_dashboard_expense_group_currency.rollback.sql"
    );
  });

  it("catches a rollback left behind by a deleted or renamed migration", () => {
    const problems = rollbackProblems(["a.sql"], ["a.rollback.sql", "b.rollback.sql"]);
    expect(problems.orphaned).toEqual(["b.rollback.sql"]);
    expect(describeProblems(problems)).toContain("supabase/rollback/b.rollback.sql");
  });

  it("catches a rollback filed under a name that does not follow the convention", () => {
    // `a.rollback.sql` is the convention; `a_rollback.sql` is not, and would otherwise sit beside the
    // migration looking like coverage while nothing reads it.
    const problems = rollbackProblems(["a.sql"], ["a_rollback.sql"]);
    expect(problems.missing).toEqual(["a.sql"]);
    expect(problems.orphaned).toEqual(["a_rollback.sql"]);
  });
});

describe("#310 the real directories", () => {
  it("has migrations to check, so a renamed or emptied directory cannot pass silently", () => {
    expect(migrations.length).toBeGreaterThan(0);
    expect(rollbacks.length).toBeGreaterThan(0);
  });

  it("gives every migration a rollback and every rollback a migration", () => {
    const problems = rollbackProblems(migrations, rollbacks);
    expect(problems.missing, describeProblems(problems) ?? undefined).toEqual([]);
    expect(problems.orphaned, describeProblems(problems) ?? undefined).toEqual([]);
  });

  it("follows the naming convention in both directories", () => {
    for (const migration of migrations) {
      expect(migration.endsWith(MIGRATION_SUFFIX)).toBe(true);
    }
    for (const rollback of rollbacks) {
      expect(rollback.endsWith(ROLLBACK_SUFFIX)).toBe(true);
    }
  });
});

describe("#310 the check runs where CI already runs", () => {
  it("is reached by the Test job, so it needs no new job and no arguments", () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    const workflow = readFileSync(join(process.cwd(), ".github/workflows/ci.yml"), "utf8");

    // The suite this file belongs to is what CI runs; if either link moves, the guard stops guarding.
    expect(pkg.scripts.test).toContain("vitest");
    expect(workflow).toContain("npm test");
  });
});
