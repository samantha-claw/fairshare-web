#!/usr/bin/env node
// #310: nothing checked that a migration has a rollback.
//
// `supabase/migrations/` and `supabase/rollback/` correspond exactly, one
// `<name>.rollback.sql` per `<name>.sql`, including the baseline. Nothing enforced it: no file under
// `.github/` and nothing under `scripts/` mentioned the rollback directory, so a migration could
// merge without a rollback and no job would notice. #307 came within one review comment of doing
// exactly that with six green checks.
//
// The rule is one file comparison and nothing else: it does not read either file's SQL, does not
// judge whether a migration is reversible, and has no opinion about what a rollback contains. Those
// are per-migration questions, and the two tests added with #307 already answer them for that
// migration.
//
// `tests/migration-rollback-pairs.test.ts` runs this against the real tree in the Test job that CI
// already runs, so the check needs no job, no arguments and no second place to drift.

import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

export const MIGRATIONS_DIR = "supabase/migrations";
export const ROLLBACK_DIR = "supabase/rollback";
export const MIGRATION_SUFFIX = ".sql";
export const ROLLBACK_SUFFIX = ".rollback.sql";

/** The rollback file a migration is expected to have beside it. */
export function rollbackNameFor(migration) {
  return migration.slice(0, -MIGRATION_SUFFIX.length) + ROLLBACK_SUFFIX;
}

/** The migration a rollback file is expected to belong to. */
export function migrationNameFor(rollback) {
  return rollback.slice(0, -ROLLBACK_SUFFIX.length) + MIGRATION_SUFFIX;
}

/**
 * The two ways the directories can disagree, given their file names.
 *
 * @param {readonly string[]} migrations file names under the migrations directory
 * @param {readonly string[]} rollbacks file names under the rollback directory
 * @returns {{ missing: string[], orphaned: string[] }} sorted file names, empty when they correspond
 */
export function rollbackProblems(migrations, rollbacks) {
  const rollbackSet = new Set(rollbacks);
  const migrationSet = new Set(migrations);

  const missing = migrations
    .filter((migration) => !rollbackSet.has(rollbackNameFor(migration)))
    .sort();

  const orphaned = rollbacks
    .filter((rollback) => {
      if (!rollback.endsWith(ROLLBACK_SUFFIX)) return true;
      return !migrationSet.has(migrationNameFor(rollback));
    })
    .sort();

  return { missing, orphaned };
}

/** A readable failure, or null when the two directories correspond. */
export function describeProblems({ missing, orphaned }) {
  if (missing.length === 0 && orphaned.length === 0) return null;

  const lines = [];
  for (const migration of missing) {
    lines.push(`  ${MIGRATIONS_DIR}/${migration} has no ${ROLLBACK_DIR}/${rollbackNameFor(migration)}`);
  }
  for (const rollback of orphaned) {
    lines.push(`  ${ROLLBACK_DIR}/${rollback} has no migration it belongs to`);
  }
  return lines.join("\n");
}

function fileNames(dir) {
  return readdirSync(dir)
    .filter((name) => statSync(join(dir, name)).isFile())
    .sort();
}

function main() {
  const root = process.cwd();
  const migrations = fileNames(join(root, MIGRATIONS_DIR)).filter((name) =>
    name.endsWith(MIGRATION_SUFFIX)
  );
  const rollbacks = fileNames(join(root, ROLLBACK_DIR));

  const problems = rollbackProblems(migrations, rollbacks);
  const description = describeProblems(problems);

  if (description) {
    console.error("#310 every migration needs a matching rollback:\n" + description);
    process.exit(1);
  }

  console.log(`#310 ${migrations.length} migrations, ${rollbacks.length} rollbacks, all paired.`);
}

// Only when run directly: the test imports the functions above.
if (process.argv[1] && process.argv[1].endsWith("migration-rollback-pairs.mjs")) {
  main();
}
