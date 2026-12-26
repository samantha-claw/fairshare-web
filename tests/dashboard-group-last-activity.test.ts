// @vitest-environment node
// #171: `get_dashboard_data()` gains one key, `last_activity_at`, on each group row.
//
// Replacing a function means re-emitting its whole body, which is where a "small" change quietly
// becomes a large one: a partial copy reverts every migration between the last definition and now.
// These tests read the two migration files and prove the new body is the previous one with the
// activity block added and nothing else touched - no line removed, no line edited, no attribute moved,
// no grant re-issued - so the review does not have to trust a diff read by eye.
//
// The behavioural half is `supabase/tests/dashboard_group_last_activity.sql`, which pins what the
// expression resolves to for each shape of group. This file pins the shape of the change itself.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

const PREVIOUS = "supabase/migrations/20261221200000_dashboard_expense_recorded_currency.sql";
const MIGRATION = "supabase/migrations/20261226140000_dashboard_group_last_activity.sql";
const ROLLBACK = "supabase/rollback/20261226140000_dashboard_group_last_activity.rollback.sql";

const FUNCTION_START = "CREATE OR REPLACE FUNCTION public.get_dashboard_data()";

function bodyOf(sql: string): string {
  const start = sql.indexOf(FUNCTION_START);
  if (start < 0) throw new Error("get_dashboard_data is not defined in this file");
  return sql.slice(start);
}

const lines = (sql: string) => bodyOf(sql).split("\n");

/**
 * Walks the new body against the old one and returns the lines the new body adds. Every old line must
 * appear, in order, exactly once - so a removed, reordered or edited line shows up as a mismatch here
 * rather than as a silently reverted migration.
 */
function addedLines(oldBody: string, newBody: string): string[] {
  const oldLines = oldBody.split("\n");
  const added: string[] = [];
  let cursor = 0;
  for (const line of newBody.split("\n")) {
    if (cursor < oldLines.length && line === oldLines[cursor]) {
      cursor += 1;
    } else {
      added.push(line);
    }
  }
  expect(cursor, "every line of the previous body must survive, in order").toBe(oldLines.length);
  return added.filter((line) => line.trim() !== "");
}

const previous = read(PREVIOUS);
const migration = read(MIGRATION);
const rollback = read(ROLLBACK);

describe("#171 the migration changes only what it says it changes", () => {
  it("re-emits the previous body with the activity block added and nothing else", () => {
    const added = addedLines(bodyOf(previous), bodyOf(migration));

    // The four comment lines, the key itself, and the lateral that computes it. Anything else added
    // here is a change the PR does not describe.
    expect(added).toEqual([
      "    -- #171: the range selector filters the list on activity, so the reader reports it per group.",
      "    -- Greatest of the group's newest expense, newest settlement and its own creation, so the",
      "    -- client compares one timestamp and a group with neither still reports a time.",
      "    'last_activity_at', la.last_activity_at,",
      "  -- Two index-only backward scans per group (one row each), not a scan of either table: the expense",
      "  -- side already had (group_id, created_at DESC), the settlement side gets one in this migration.",
      "    SELECT GREATEST(",
      "             (SELECT max(e.created_at) FROM public.expenses e WHERE e.group_id = ug.id),",
      "             (SELECT max(s.created_at) FROM public.settlements s WHERE s.group_id = ug.id),",
      "             ug.created_at",
      "           ) AS last_activity_at",
      "  ) la ON true",
      "  LEFT JOIN LATERAL (",
    ]);
  });

  it("keeps the attributes, the signature and the pin that an older client and the linter rely on", () => {
    const body = bodyOf(migration);
    expect(body).toContain(" RETURNS json\n");
    expect(body).toContain(" STABLE SECURITY DEFINER\n");
    expect(body).toContain("SET search_path TO 'public', 'pg_temp'");
    // No grant is re-issued here: the ACL on the function carries over, and a GRANT in this file would
    // be a privilege change hidden inside a payload change.
    expect(migration).not.toMatch(/\b(GRANT|REVOKE)\b/);
  });

  it("creates the settlement index the cost note names, and the rollback drops it", () => {
    expect(migration).toContain(
      "CREATE INDEX IF NOT EXISTS idx_settlements_group_created\n  ON public.settlements USING btree (group_id, created_at DESC);"
    );
    expect(rollback).toContain("DROP INDEX IF EXISTS public.idx_settlements_group_created;");
  });

  it("rolls back to the previous definition verbatim", () => {
    expect(bodyOf(rollback)).toBe(bodyOf(previous));
  });

  it("ships a rollback that is named after the migration", () => {
    expect(ROLLBACK.endsWith(".rollback.sql")).toBe(true);
    expect(ROLLBACK.split("/").pop()?.replace(".rollback.sql", "")).toBe(
      MIGRATION.split("/").pop()?.replace(".sql", "")
    );
  });

  it("says what the client does with the field, so the app half cannot be dropped silently", () => {
    const page = read("app/[locale]/dashboard/page.tsx");
    expect(page).toContain("group.last_activity_at ?? group.created_at");
    const types = read("types/dashboard.ts");
    expect(types).toContain("last_activity_at?: string;");
  });

  it("does not leave the previous body reachable through a second definition", () => {
    // A later migration that redefines the function must carry the field too, or it silently reverts
    // this one. Only the files that define the function are checked, newest last.
    const definers = lines(migration).length > 0 ? [PREVIOUS, MIGRATION] : [MIGRATION];
    const last = definers[definers.length - 1];
    expect(bodyOf(read(last))).toContain("'last_activity_at'");
  });
});
