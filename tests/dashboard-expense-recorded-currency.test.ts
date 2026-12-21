// @vitest-environment node
// #406: get_dashboard_data's recent-expense rows now carry the currency the expense was recorded in,
// not only its group's current one. The function is restated in full by every migration that touches
// it, so this holds both halves of the risk: the column is there, and the rest of the body is
// untouched - a partial copy would silently revert the migrations between the baseline and now.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

const NEW = "supabase/migrations/20261221200000_dashboard_expense_recorded_currency.sql";
const ROLLBACK = "supabase/rollback/20261221200000_dashboard_expense_recorded_currency.rollback.sql";
const PREVIOUS = "supabase/migrations/20261217063000_dashboard_expense_group_currency.sql";

const OLD_LINE = "      e.id, e.name, e.amount, e.created_at, e.group_id,\n";
const NEW_LINE = "      e.id, e.name, e.amount, e.created_at, e.group_id, e.currency,\n";

function functionBody(sql: string): string {
  const start = sql.indexOf("CREATE OR REPLACE FUNCTION public.get_dashboard_data()");
  if (start < 0) throw new Error("get_dashboard_data is not defined in this migration");
  const end = sql.indexOf("$function$;", start);
  if (end < 0) throw new Error("the function body is not terminated");
  return sql.slice(start, end + "$function$;".length);
}

describe("#406 the dashboard's recent-expense rows carry their recorded currency", () => {
  it("selects the expense's own currency, not only the group's", () => {
    const body = functionBody(read(NEW));
    expect(body).toContain(NEW_LINE);
    // The group's currency stays: the client's fallback arm reads it, and it is the only label a
    // payload predating this field has.
    expect(body).toContain("json_build_object('name', g.name, 'currency', g.currency) as expense_group");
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
    expect(functionBody(read(ROLLBACK))).toBe(functionBody(read(PREVIOUS)));
  });

  it("rolls back only the one line, from the same body the migration carries", () => {
    const rollback = functionBody(read(ROLLBACK));
    const migration = functionBody(read(NEW));

    expect(rollback).toBe(migration.replace(NEW_LINE, OLD_LINE));
    expect(rollback).not.toContain("e.group_id, e.currency");
  });

  it("keeps the function's contract otherwise: security definer, pinned search_path, same signature", () => {
    const sql = read(NEW);
    expect(sql).toContain("LANGUAGE plpgsql");
    expect(sql).toContain("STABLE SECURITY DEFINER");
    expect(sql).toContain("SET search_path TO 'public', 'pg_temp'");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.get_dashboard_data()\n RETURNS json");
  });
});
