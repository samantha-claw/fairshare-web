// @vitest-environment node
// The settlement ceiling, checked as a change rather than as a summary of one.
//
// `create_settlement` is replaced wholesale by the settlement-cap migration, the same way the expense-cap
// migration replaced it, so the risk is the same: a partial copy silently reverts every migration between
// the last definition and now. These tests read the new migration and the file it restates and prove the
// new body is that one with the ceiling block added and nothing else - no line removed, reordered or
// edited. The behavioural half is `supabase/tests/settlement_amount_cap.sql`.
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

const PREVIOUS = "supabase/migrations/20261226050000_expense_amount_cap.sql";
const MIGRATION = "supabase/migrations/20261226060000_settlement_amount_cap.sql";
const ROLLBACK = "supabase/rollback/20261226060000_settlement_amount_cap.rollback.sql";

const previous = read(PREVIOUS);
const migration = read(MIGRATION);
const rollback = read(ROLLBACK);

function bodyOf(sql: string, name: string): string {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  if (start < 0) throw new Error(`${name} is not defined in this file`);
  const end = sql.indexOf("$function$;", start) + "$function$;".length;
  return sql.slice(start, end);
}

/** Every previous line must appear, in order, exactly once; what is left over is what this file added. */
function addedLines(previousBody: string, nextBody: string): string[] {
  const prev = previousBody.split("\n");
  const added: string[] = [];
  let cursor = 0;
  for (const line of nextBody.split("\n")) {
    if (cursor < prev.length && line === prev[cursor]) {
      cursor += 1;
    } else {
      added.push(line);
    }
  }
  expect(cursor, "every line of the previous body is still there, in order").toBe(prev.length);
  return added;
}

describe("the settlement ceiling migration", () => {
  const body = bodyOf(migration, "create_settlement");
  const added = addedLines(bodyOf(previous, "create_settlement"), body);

  it("adds only the ceiling block, and nothing else", () => {
    // Indentation is not the claim; content and order are. `addedLines` already proved nothing else moved.
    const code = added.map((line) => line.trim()).filter((line) => line !== "");
    expect(code).toEqual([
      "-- The ceiling, after the debt check and before the pending one. The debt bound is tighter and better",
      "-- aimed for normal amounts, so it answers first: a caller who is over-reaching is told they cannot",
      "-- settle more than they owe, which is the sentence that lets them fix it. This constant only binds",
      "-- where the debt itself exceeds 10,000,000 - reachable in a high-nominal currency while the expense",
      "-- cap stays at 1,000,000 - and there it is the backstop with its own sentence.",
      "IF _amount > 10000000 THEN",
      "RAISE EXCEPTION 'Settlement amount cannot be more than 10,000,000';",
      "END IF;",
    ]);
  });

  it("puts the ceiling after the debt check and before the pending one", () => {
    const debt = body.indexOf("IF _amount > -v_net THEN");
    const ceiling = body.indexOf("IF _amount > 10000000 THEN");
    const pending = body.indexOf("IF v_pending + _amount > -v_net THEN");
    expect(debt).toBeGreaterThan(-1);
    expect(ceiling).toBeGreaterThan(debt);
    expect(pending).toBeGreaterThan(ceiling);
  });

  it("states one number in both places, and the same one", () => {
    // The column bound and the RPC bound are the same constant; two literals that could drift are the
    // defect this assertion exists to catch.
    expect(migration).toContain("ADD CONSTRAINT settlements_amount_cap CHECK (amount <= 10000000)");
    expect(body).toContain("IF _amount > 10000000 THEN");
    expect(body).toMatch(/Settlement amount cannot be more than 10,000,000/);
    // And no other number is left behind in the ceiling sentence.
    expect(body).not.toMatch(/cannot be more than 1,000,000/);
  });

  it("keeps the decimals rule in the body it restates", () => {
    expect(body).toContain("IF _amount <> round(_amount, public.currency_exponent(v_currency)) THEN");
    expect(body).not.toContain("round(_amount, 2)");
  });

  it("names the baseline it restates, so the claim can be checked", () => {
    expect(migration).toContain("20261226050000_expense_amount_cap.sql");
  });

  it("is the newest definition of create_settlement in the chain", () => {
    const dir = resolve(process.cwd(), "supabase/migrations");
    const files = readdirSync(dir).filter((name) => name.endsWith(".sql")).sort();
    const definers = files.filter((file) =>
      readFileSync(join(dir, file), "utf8").includes("CREATE OR REPLACE FUNCTION public.create_settlement(")
    );
    expect(definers[definers.length - 1]).toBe(MIGRATION.split("/").pop());
  });

  it("ships a rollback that restores the previous body byte-identically", () => {
    expect(bodyOf(rollback, "create_settlement")).toBe(bodyOf(previous, "create_settlement"));
    expect(rollback).toContain("DROP CONSTRAINT IF EXISTS settlements_amount_cap");
  });

  it("does not create an index, so there is none to guard with IF NOT EXISTS", () => {
    expect(migration).not.toMatch(/CREATE\s+(UNIQUE\s+)?INDEX/i);
  });
});

describe("the expense-cap migration no longer says settlements are uncapped", () => {
  it("does not carry the sentence the ceiling made false", () => {
    expect(previous).not.toContain("Settlements are deliberately not capped");
  });

  it("points at the ceiling instead", () => {
    expect(previous).toContain("20261226060000_settlement_amount_cap.sql");
  });
});
