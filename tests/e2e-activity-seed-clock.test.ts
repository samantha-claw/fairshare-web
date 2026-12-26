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
// WHAT THIS HOLDS, AND WHAT IT DOES NOT. It reads the expressions out of `e2e/seed.sql` rather than
// restating them, so removing the clamp fails here, and it walks the clocks on either side of the
// window. It does not execute SQL - the E2E job does that - so it is the guard on the fixture's
// shape, not a substitute for a run at 00:30.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const seed = readFileSync("e2e/seed.sql", "utf8");
/** The seed with its SQL comments blanked, so the reader sees expressions and not prose. */
const clean = seed.replace(/--[^\n]*/g, "");

const CLAMPED_TODAY = /greatest\(date_trunc\('day', now\(\)\), now\(\) - interval '(\d+) hours'\)/;
const PLAIN_FIVE_HOURS = /now\(\) - interval '5 hours'/;
const SETTLEMENT = /now\(\) - interval '(\d+) hours'/;

/**
 * The expense row's timestamp expression: the clamped form when it is there, the plain one when it is
 * not, so removing the clamp fails the first case below instead of making this reader throw and
 * turning every case red for one reason.
 */
function todayRowExpression(): string {
  const clamped = CLAMPED_TODAY.exec(clean);
  if (clamped) return clamped[0];
  const plain = PLAIN_FIVE_HOURS.exec(clean);
  return plain ? plain[0] : "";
}

/** The newest row's time under the seed's own expression: midnight today, or five hours back if later. */
function todayRowTime(now: Date): Date {
  const expression = todayRowExpression();
  const hours = /now\(\) - interval '(\d+) hours'/.exec(expression);
  if (!hours) throw new Error(`the expense row carries no hour offset: ${JSON.stringify(expression)}`);
  const plain = new Date(now.getTime() - Number(hours[1]) * 60 * 60 * 1000);
  if (!expression.startsWith("greatest(")) return plain;
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  return plain > midnight ? plain : midnight;
}

/** The settlement row's age in hours, which the spec asserts is at least one. */
function settlementAgeHours(now: Date): number {
  const hours = SETTLEMENT.exec(clean);
  if (!hours) throw new Error("the settlement row carries no hour offset");
  return Number(hours[1]);
}

const day = (date: Date) => `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
const at = (hour: number, minute = 30) => new Date(2026, 11, 26, hour, minute, 0);

describe("#666 the seeded feed always has a row on today", () => {
  it("clamps the expense row to the start of the day", () => {
    // Removing the clamp is the defect, so this is the assertion that fails when someone removes it.
    expect(todayRowExpression()).toContain("date_trunc('day', now())");
  });

  it("leaves the settlement row at a plain offset, so its age stays in hours", () => {
    // The trap, asserted rather than described: a clamped settlement would be minutes old at 00:30 and
    // the spec's `approved · \d+h ago` would have to be loosened to accommodate it.
    expect(settlementAgeHours(at(0))).toBeGreaterThanOrEqual(1);
    expect(SETTLEMENT.test(clean), "the settlement row is not clamped").toBe(true);
    expect(clean).not.toMatch(/greatest\(now\(\) - interval/);
  });

  it("puts the expense row on today at 00:30, where the plain offset would not", () => {
    const now = at(0);
    const plain = new Date(now.getTime() - 5 * 60 * 60 * 1000);
    expect(day(plain), "five hours before 00:30 is yesterday - the window the spec failed in").toBe("2026-12-25");
    expect(day(todayRowTime(now)), "the clamped row is today").toBe("2026-12-26");
  });

  it("leaves an ordinary hour alone, so the row is not pinned to midnight", () => {
    expect(todayRowTime(at(15)).getHours(), "15:30 - 5h is 10:30, unclamped").toBe(10);
  });

  it("gives the feed a today row and a yesterday row in every window", () => {
    for (const [hour, minute] of [[0, 30], [1, 59], [2, 3], [4, 0], [5, 30], [15, 0], [23, 30]] as const) {
      const now = at(hour, minute);
      const today = todayRowTime(now);
      const settlement = new Date(now.getTime() - settlementAgeHours(now) * 60 * 60 * 1000);
      const transfer = new Date(now.getTime() - 26 * 60 * 60 * 1000);
      const label = `${hour}:${String(minute).padStart(2, "0")}`;

      expect(day(today), `${label} - the expense row is today`).toBe(day(now));
      expect(today.getTime(), `${label} - and it is not in the future`).toBeLessThanOrEqual(now.getTime());
      // One of the other two rows has to be yesterday's, or the feed draws no YESTERDAY header.
      const yesterday = day(new Date(now.getTime() - 24 * 60 * 60 * 1000));
      expect([day(settlement), day(transfer)], `${label} - a row lands on yesterday`).toContain(yesterday);
    }
  });
});
