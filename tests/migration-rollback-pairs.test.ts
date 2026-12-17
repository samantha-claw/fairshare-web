// #310: a migration could merge without a rollback and no job noticed.
//
// `supabase/migrations/` and `supabase/rollback/` correspond exactly, one `.rollback.sql` per
// migration, but nothing enforced it. #307 added a migration with no rollback and six green checks,
// and the file appeared only because a reviewer asked for it.
//
// These tests do two things: they pin the comparison itself on fixtures, so a broken comparison fails
// here rather than passing over a clean tree, and they run it against the real directories. The last
// test pins the wiring, because a check that no CI job runs is the gap this issue is about.
//
// Both directories are read raw, never pre-filtered. [DB] found the difference: a pre-filtered list
// drops a file the filter does not recognise, so a migration saved as `probe.SQL` was invisible to
// the check and the naming test that looped over the same filtered list agreed with it. A guard
// against silent bypass should not be bypassable by a file extension.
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

const migrations = files(MIGRATIONS_DIR);
const rollbacks = files(ROLLBACK_DIR);

describe("#310 the comparison itself", () => {
  it("names the rollback a migration is expected to have", () => {
    expect(rollbackNameFor("20261217063000_dashboard_expense_group_currency.sql")).toBe(
      "20261217063000_dashboard_expense_group_currency.rollback.sql"
    );
  });

  it("passes a tree where every migration is paired", () => {
    const paired = rollbackProblems(["a.sql", "b.sql"], ["a.rollback.sql", "b.rollback.sql"]);
    expect(paired).toEqual({ unexpected: [], missing: [], orphaned: [] });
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

  it("catches a migration whose extension is not .sql, the hole [DB] found", () => {
    // A copy of a real migration saved as `99999999999999_probe.SQL` used to leave the check
    // reporting everything paired and exiting 0, because the case-sensitive filter dropped it before
    // anything looked at it.
    const problems = rollbackProblems(["a.sql", "99999999999999_probe.SQL"], ["a.rollback.sql"]);
    expect(problems.unexpected).toEqual(["99999999999999_probe.SQL"]);
    expect(describeProblems(problems)).toContain("99999999999999_probe.SQL");
    // The paired migration is still paired: the probe is reported as a problem, not as a gap.
    expect(problems.missing).toEqual([]);
  });
});

describe("#310 the real directories", () => {
  it("has migrations to check, so a renamed or emptied directory cannot pass silently", () => {
    expect(migrations.filter((name) => name.endsWith(MIGRATION_SUFFIX)).length).toBeGreaterThan(0);
    expect(rollbacks.length).toBeGreaterThan(0);
  });

  it("gives every migration a rollback and every rollback a migration", () => {
    const problems = rollbackProblems(migrations, rollbacks);
    expect(problems.unexpected, describeProblems(problems) ?? undefined).toEqual([]);
    expect(problems.missing, describeProblems(problems) ?? undefined).toEqual([]);
    expect(problems.orphaned, describeProblems(problems) ?? undefined).toEqual([]);
  });

  it("follows the naming convention in both directories", () => {
    // Over the raw listings, so a file that is not a `.sql` migration fails here too rather than
    // being filtered out of the loop that is meant to catch it.
    for (const migration of migrations) {
      expect(migration.endsWith(MIGRATION_SUFFIX), `${MIGRATIONS_DIR}/${migration}`).toBe(true);
    }
    for (const rollback of rollbacks) {
      expect(rollback.endsWith(ROLLBACK_SUFFIX), `${ROLLBACK_DIR}/${rollback}`).toBe(true);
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
