// @vitest-environment node
// #112: get_dashboard_data's recent-expense rows carry the group's currency, so the feed can format a
// stored amount in the currency it was recorded in. The function is restated in full by every migration
// that touches it, so this holds both halves of the risk: the key is there, and the rest of the body is
// untouched - a partial copy would silently revert the migrations between the baseline and now.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

const NEW = "supabase/migrations/20261217063000_dashboard_expense_group_currency.sql";
const ROLLBACK = "supabase/rollback/20261217063000_dashboard_expense_group_currency.rollback.sql";
const PREVIOUS = "supabase/migrations/20261212190000_group_members_soft_leave.sql";

const OLD_LINE = "json_build_object('name', g.name) as expense_group";
const NEW_LINE = "json_build_object('name', g.name, 'currency', g.currency) as expense_group";

function functionBody(sql: string): string {
  const start = sql.indexOf("CREATE OR REPLACE FUNCTION public.get_dashboard_data()");
  if (start < 0) throw new Error("get_dashboard_data is not defined in this migration");
  const end = sql.indexOf("$function$;", start);
  if (end < 0) throw new Error("the function body is not terminated");
  return sql.slice(start, end + "$function$;".length);
}

describe("#112 the dashboard's expense_group carries a currency", () => {
  it("adds the currency key to the json object", () => {
    expect(functionBody(read(NEW))).toContain(NEW_LINE);
  });

  it("is the previous body with only that one line changed", () => {
    const previous = functionBody(read(PREVIOUS));
    expect(previous.split(OLD_LINE)).toHaveLength(2);

    const expected = previous.replace(OLD_LINE, NEW_LINE);
    const actual = functionBody(read(NEW));

    expect(actual).not.toBe(previous);
    expect(actual).toBe(expected);
  });

  it("takes its body from the last migration that defined the function, not the baseline", () => {
    const baseline = read("supabase/migrations/20261210202000_baseline_public_schema.sql");
    const actual = functionBody(read(NEW));

    expect(actual).not.toBe(functionBody(baseline));
    expect(actual).toContain("left_at IS NULL");
  });

  it("has a rollback that restores the previous body verbatim", () => {
    const rollback = functionBody(read(ROLLBACK));
    const previous = functionBody(read(PREVIOUS));

    expect(rollback).toBe(previous);
  });

  it("rolls back only the one line, from the same body the migration carries", () => {
    const rollback = functionBody(read(ROLLBACK));
    const migration = functionBody(read(NEW));

    expect(rollback).toBe(migration.replace(NEW_LINE, OLD_LINE));
    expect(rollback).not.toContain("'currency', g.currency");
  });
});
