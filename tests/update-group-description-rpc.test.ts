// @vitest-environment node
// #576: the description can be displayed but never edited. The fix is one RPC, and the invariants that
// make it safe are all in its SQL, so this pins them there rather than leaving them to a reviewer's
// memory. It reads the migration and the rollback as text, the way `amount-scale-sql-parity` reads the
// money rules, because there is no database in CI to call the function against.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const MIGRATION = readFileSync(
  join(ROOT, "supabase/migrations/20261225020000_update_group_description.sql"),
  "utf8"
);
const ROLLBACK = readFileSync(
  join(ROOT, "supabase/rollback/20261225020000_update_group_description.rollback.sql"),
  "utf8"
);
const CREATE_GROUP = readFileSync(join(ROOT, "supabase/migrations/20261212380000_create_group_rpc.sql"), "utf8");

describe("#576 the description update is owner-only and bounded in the function", () => {
  it("is a SECURITY DEFINER function with its search_path pinned", () => {
    expect(MIGRATION).toMatch(/CREATE OR REPLACE FUNCTION public\.update_group_description\(_group_id uuid, _description text\)/);
    expect(MIGRATION).toMatch(/SECURITY DEFINER/);
    expect(MIGRATION).toMatch(/SET search_path TO 'public', pg_temp/);
  });

  it("checks the caller is the owner, and gives a stranger the same answer as a member", () => {
    expect(MIGRATION).toMatch(/v_group\.owner_id <> v_uid/);
    expect(MIGRATION).toMatch(/Only the group owner can change its description/);
    // One SELECT by id, so "not there" and "not yours" cannot be told apart by the response.
    expect(MIGRATION).toMatch(/FROM public\.groups WHERE id = _group_id\s+FOR UPDATE/);
  });

  it("normalizes exactly the way create_group does", () => {
    const expression = /nullif\(btrim\(coalesce\((_description|p_description), ''\)\), ''\)/;
    expect(MIGRATION).toMatch(expression);
    expect(CREATE_GROUP).toMatch(expression);
  });

  it("enforces the 500 bound here, with the number in the refusal", () => {
    expect(MIGRATION).toMatch(/c_description_max CONSTANT integer := 500/);
    expect(MIGRATION).toMatch(/char_length\(v_description\) > c_description_max/);
    expect(MIGRATION).toMatch(/DETAIL = format\('the limit is %s characters, this description is %s'/);
    // The same SQLSTATE the CHECK raises, so a caller that handles one handles both.
    expect(MIGRATION).toMatch(/USING ERRCODE = '23514'/);
  });

  it("writes an activity row that records both sides, including a clear", () => {
    expect(MIGRATION).toMatch(/INSERT INTO public\.activity_log/);
    expect(MIGRATION).toMatch(/'group_updated'/);
    expect(MIGRATION).toMatch(/jsonb_build_object\('field', 'description', 'from', v_group\.description, 'to', v_description\)/);
  });

  it("logs nothing when the stored value would not change", () => {
    expect(MIGRATION).toMatch(/IF v_description IS NOT DISTINCT FROM v_group\.description THEN\s+RETURN;/);
  });

  it("grants the function to authenticated only", () => {
    expect(MIGRATION).toMatch(/REVOKE ALL ON FUNCTION public\.update_group_description\(uuid, text\) FROM PUBLIC, anon;/);
    expect(MIGRATION).toMatch(/GRANT EXECUTE ON FUNCTION public\.update_group_description\(uuid, text\) TO authenticated;/);
  });

  it("has a rollback that drops it, so the change is reversible", () => {
    expect(ROLLBACK).toMatch(/DROP FUNCTION IF EXISTS public\.update_group_description\(uuid, text\);/);
  });
});
