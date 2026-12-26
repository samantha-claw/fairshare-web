// @vitest-environment node
// #666's activity harness: the seeded feed always has a row on today, and this is the case that fails
// when the clamp that guarantees it is removed.
//
// WHAT WENT WRONG. `e2e/activity.spec.ts` asserts the feed carries both a TODAY and a YESTERDAY
// header. The seed wrote every row at a plain offset behind `now()` - 2, 5 and 26 hours - so between
// midnight and 02:00 the newest row was still on yesterday, the feed drew one header, and the
// assertion failed. Two hours a night, since the seed was written. Two runs bracket it:
//   #532 at 01:59:50 local -> newest row on yesterday, no TODAY header, E2E red.
//   #677 at 02:03:00 local -> four minutes later, same spec, 3/3 green.
//
// WHY THE TODAY ROW IS THE EXPENSE AND NOT THE SETTLEMENT. Clamping the settlement row would have
// been the obvious fix and it is a trap: a row clamped to midnight is minutes old on a 00:30 run, and
// the spec asserts the collapsed settlement reads `approved · \d+h ago`. The fix would have traded a
// nightly flake for a weaker assertion about the row's time. The expense row's age is asserted
// nowhere, so the clamp belongs there, and the settlement keeps an age that is genuinely hours.
//
// WHY THIS FILE READS ROWS BY THEIR ACTION. The first version of it took the first `greatest(
// date_trunc('day', now())` it found anywhere in the file as "the expense row's timestamp". Moving the
// clamp to the settlement row made it evaluate the settlement row as if it were the expense row: the
// assertion written for the trap stayed green, and the case that failed was "leaves an ordinary hour
// alone", pointing at the wrong row and the wrong clock. The rows are now located by their `action`
// value, so a clamp on the wrong row fails against that row by name.
//
// WHAT THIS HOLDS, AND WHAT IT DOES NOT. It reads the expressions out of `e2e/seed.sql` rather than
// restating them, and it walks the clocks on either side of the window. It does not execute SQL - the
// E2E job does that - so it is the guard on the fixture's shape, not a substitute for a run at 00:30.
// It also cannot see the zone the clamp is computed in: `date_trunc('day', now())` uses the DB
// session's zone and the feed groups days in the browser's zone. In CI both are UTC, so the fix holds;
// a browser zone behind the DB's would put the clamped row on the previous day again.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const seed = readFileSync("e2e/seed.sql", "utf8").replace(/--[^\n]*/g, "");

/** The body of the `insert into public."activity_log"` statement, without its `on conflict` tail. */
function activityInsert(): string {
  const start = seed.indexOf('insert into public."activity_log"');
  if (start < 0) throw new Error('the seed has no `insert into public."activity_log"`');
  const end = seed.indexOf("on conflict", start);
  return seed.slice(start, end < 0 ? seed.length : end);
}

/** Splits text on the commas that sit at bracket depth 0 and outside single quotes. */
function splitFields(text: string): string[] {
  const fields: string[] = [];
  let depth = 0;
  let quote = false;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === "'") quote = false;
      continue;
    }
    if (ch === "'") quote = true;
    else if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    else if (ch === "," && depth === 0) {
      fields.push(text.slice(from, i));
      from = i + 1;
    }
  }
  fields.push(text.slice(from));
  return fields;
}

/**
 * The activity rows of the seed, keyed by their `action` value, each mapped to its `created_at`
 * expression. Rows are identified by the action literal in their own tuple, never by a pattern that
 * happens to match somewhere in the file.
 */
function activityRows(): Map<string, string> {
  const statement = activityInsert();
  const values = /\bvalues\b/.exec(statement);
  if (!values) throw new Error("the activity insert has no `values` clause");

  const tuples: string[] = [];
  let depth = 0;
  let quote = false;
  let from = -1;
  for (let i = values.index + values[0].length; i < statement.length; i++) {
    const ch = statement[i];
    if (quote) {
      if (ch === "'") quote = false;
      continue;
    }
    if (ch === "'") quote = true;
    else if (ch === "(") {
      depth++;
      if (depth === 1) from = i + 1;
    } else if (ch === ")") {
      depth--;
      if (depth === 0 && from >= 0) {
        tuples.push(statement.slice(from, i));
        from = -1;
      }
    }
  }

  const rows = new Map<string, string>();
  for (const tuple of tuples) {
    const fields = splitFields(tuple);
    if (fields.length !== 6) {
      throw new Error(`an activity row has ${fields.length} columns, not 6: ${tuple.trim().slice(0, 80)}`);
    }
    const action = fields[3].trim().replace(/^'|'$/g, "");
    rows.set(action, fields[5].trim());
  }
  return rows;
}

const rows = activityRows();

function expressionFor(action: string): string {
  const expression = rows.get(action);
  if (!expression) throw new Error(`the seed has no activity row with action '${action}'`);
  return expression;
}

/** `greatest(date_trunc('day', now()), now() - interval 'N hours')` and nothing else. */
const CLAMPED = /^greatest\(\s*date_trunc\('day', now\(\)\),\s*now\(\) - interval '(\d+) hours'\s*\)$/;
/** A bare `now() - interval 'N hours'`. */
const PLAIN = /^now\(\) - interval '(\d+) hours'$/;

/** The hour offset an expression carries, whichever form it is in. */
function offsetHours(expression: string): number {
  const match = /now\(\) - interval '(\d+) hours'/.exec(expression);
  if (!match) throw new Error(`the expression carries no hour offset: ${JSON.stringify(expression)}`);
  return Number(match[1]);
}

/** The row's timestamp under its own expression at a given clock: midnight today, or the plain offset if later. */
function rowTime(expression: string, now: Date): Date {
  const plain = new Date(now.getTime() - offsetHours(expression) * 60 * 60 * 1000);
  if (!expression.startsWith("greatest(")) return plain;
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  return plain > midnight ? plain : midnight;
}

const day = (date: Date) => `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
const at = (hour: number, minute = 30) => new Date(2026, 11, 26, hour, minute, 0);

describe("#666 the seeded feed always has a row on today", () => {
  it("clamps the expense row, and only the expense row, to the start of the day", () => {
    // Removing the clamp from the expense row fails here, by name.
    expect(expressionFor("expense_added"), "the expense row carries the clamp").toMatch(CLAMPED);
  });

  it("leaves every other activity row at a plain offset, so no other row is clamped", () => {
    // The trap, asserted against the row it belongs to: clamping the settlement row fails here, and so
    // does clamping any row other than the expense.
    for (const action of rows.keys()) {
      if (action === "expense_added") continue;
      expect(expressionFor(action), `'${action}' is not clamped`).not.toContain("date_trunc(");
      expect(expressionFor(action), `'${action}' carries a plain offset`).toMatch(PLAIN);
    }
  });

  it("leaves the settlement row's age in hours, which is what the spec asserts", () => {
    // A clamped settlement would be minutes old at 00:30 and the spec's `approved · \d+h ago` would
    // have to be loosened to accommodate it.
    expect(offsetHours(expressionFor("settlement_approved")), "the settlement row is at least an hour old").toBeGreaterThanOrEqual(1);
    expect(rowTime(expressionFor("settlement_approved"), at(0)).getHours(), "and it is not moved to midnight").toBe(22);
  });

  it("puts the expense row on today at 00:30, where the plain offset would not", () => {
    const now = at(0);
    const plain = new Date(now.getTime() - offsetHours(expressionFor("expense_added")) * 60 * 60 * 1000);
    expect(day(plain), "the plain offset lands on yesterday - the window the spec failed in").toBe("2026-12-25");
    expect(day(rowTime(expressionFor("expense_added"), now)), "the clamped row is today").toBe("2026-12-26");
  });

  it("leaves an ordinary hour alone, so the row is not pinned to midnight", () => {
    const now = at(15);
    const expected = 15 - offsetHours(expressionFor("expense_added"));
    expect(rowTime(expressionFor("expense_added"), now).getHours(), `${expected}:30, unclamped`).toBe(expected);
  });

  it("gives the feed a today row and a yesterday row in every window", () => {
    for (const [hour, minute] of [[0, 30], [1, 59], [2, 3], [4, 0], [5, 30], [15, 0], [23, 30]] as const) {
      const now = at(hour, minute);
      const today = rowTime(expressionFor("expense_added"), now);
      const settlement = rowTime(expressionFor("settlement_approved"), now);
      const transfer = rowTime(expressionFor("ownership_transferred"), now);
      const label = `${hour}:${String(minute).padStart(2, "0")}`;

      expect(day(today), `${label} - the expense row is today`).toBe(day(now));
      expect(today.getTime(), `${label} - and it is not in the future`).toBeLessThanOrEqual(now.getTime());
      // One of the other two rows has to be yesterday's, or the feed draws no YESTERDAY header.
      const yesterday = day(new Date(now.getTime() - 24 * 60 * 60 * 1000));
      expect([day(settlement), day(transfer)], `${label} - a row lands on yesterday`).toContain(yesterday);
    }
  });
});
