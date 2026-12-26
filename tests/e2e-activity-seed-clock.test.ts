// @vitest-environment node
// #666's activity harness: the seed's newest row is clamped to the start of the day, and this is the
// case that fails if that clamp is removed.
//
// WHAT WENT WRONG. `e2e/seed.sql` wrote its newest row at `now() - interval '2 hours'` and
// `e2e/activity.spec.ts` asserts the feed carries both a TODAY and a YESTERDAY header. Between
// midnight and 02:00 the newest row is still on yesterday, so the feed draws one header and the
// assertion fails. It is a two-hour window every night, and it is not a flake: it is the fixture
// describing a page state the fixture cannot produce at that hour.
//
// Two runs bracket it, and both are on record:
//   #532 at 01:59:50 local  -> the row landed on yesterday, no TODAY header, E2E red.
//   #677 at 02:03:00 local  -> four minutes later, the same spec, 3/3 green.
//
// WHAT THIS HOLDS, AND WHAT IT DOES NOT. It reads the expression out of the seed rather than
// restating it, so deleting the clamp fails here, and it walks the two boundary clocks to show what
// the clamp does. It does not execute SQL - the E2E job does that - so it is the guard on the
// fixture's shape, not a substitute for a run at 00:30.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const seed = readFileSync("e2e/seed.sql", "utf8");

/** The seed with its SQL comments blanked, so the reader sees expressions and not prose. */
const clean = seed.replace(/--[^\n]*/g, "");

const CLAMPED = /greatest\(now\(\) - interval '(\d+) hours', date_trunc\('day', now\(\)\)\)/;
const PLAIN = /now\(\) - interval '(\d+) hours'/;

/**
 * The timestamp expression the seed gives its newest activity row: the clamped form when it is there,
 * the plain one when it is not, so removing the clamp fails the first case below instead of making
 * this reader throw and turning every case red for one reason.
 */
function newestRowExpression(): string {
  const clamped = CLAMPED.exec(clean);
  if (clamped) return clamped[0];
  const plain = PLAIN.exec(clean);
  return plain ? plain[0] : "";
}

/** The newest row's time, read from the seed's own expression rather than restated here. */
function seededTime(now: Date): Date {
  const expression = newestRowExpression();
  const hours = /now\(\) - interval '(\d+) hours'/.exec(expression);
  if (!hours) throw new Error(`the seed's newest row carries no hour offset: ${JSON.stringify(expression)}`);
  const plain = new Date(now.getTime() - Number(hours[1]) * 60 * 60 * 1000);
  if (!expression.startsWith("greatest(")) return plain;
  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);
  return plain > startOfDay ? plain : startOfDay;
}

const day = (date: Date) => `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;

describe("#666 the seeded feed always has a row on today", () => {
  it("clamps the newest row to the start of the day", () => {
    // Removing the clamp is the defect, so this is the assertion that fails when someone removes it.
    expect(newestRowExpression()).toContain("date_trunc('day', now())");
  });

  it("lands on today at 00:30, where the plain offset would not", () => {
    const at = new Date(2026, 11, 26, 0, 30, 0);
    const plain = new Date(at.getTime() - 2 * 60 * 60 * 1000);
    expect(day(plain), "two hours before 00:30 is yesterday - the window the spec failed in").toBe("2026-12-25");
    expect(day(seededTime(at)), "the clamped row is today").toBe("2026-12-26");
  });

  it("leaves an ordinary hour alone, so the row is not pinned to midnight", () => {
    const at = new Date(2026, 11, 26, 15, 0, 0);
    expect(seededTime(at).getHours(), "15:00 - 2h is still 13:00, unclamped").toBe(13);
  });

  it("gives the feed a today row and a yesterday row at both edges of the window", () => {
    for (const hour of [0, 1, 2, 23]) {
      const now = new Date(2026, 11, 26, hour, 30, 0);
      const newest = seededTime(now);
      const oldest = new Date(now.getTime() - 26 * 60 * 60 * 1000);
      expect(day(newest), `at ${hour}:30 the newest row is today`).toBe(day(now));
      expect(day(oldest), `at ${hour}:30 the 26-hour row is a different day`).not.toBe(day(now));
    }
  });
});
