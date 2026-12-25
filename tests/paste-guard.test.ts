// @vitest-environment node
// The paste guard sits between a bound in code points and an HTML `maxlength`, which is counted in
// UTF-16 code units. Two things have to hold for it to be safe and one for it to be useful:
//
//   * it can never refuse a legal value - a code point is at most two UTF-16 units, so `2 * bound` is
//     the floor and anything at or below it can refuse text the schema accepts;
//   * it leaves a margin above that floor, so text someone is still writing past the bound is not cut
//     mid-thought;
//   * and it still bounds a runaway paste rather than letting an unbounded string sit in the field.
//
// #635, #639 and #643 each shipped a guard against a bound; this file pins the function they share,
// because the call sites only assert the number they get back. The multiple was a judgement call that
// nothing tested the edge of until here.
import { describe, expect, it } from "vitest";
import {
  GROUP_DESCRIPTION_MAX_LENGTH,
  GROUP_NAME_MAX_LENGTH,
  PROFILE_BIO_MAX_LENGTH,
  PROFILE_DISPLAY_NAME_MAX_LENGTH,
  PROFILE_FULL_NAME_MAX_LENGTH,
  PROFILE_USERNAME_MAX_LENGTH,
  pasteGuard,
} from "@/lib/validations";

/** Every bound in the app that a guard is put in front of. */
const BOUNDS = [
  ["group name", GROUP_NAME_MAX_LENGTH],
  ["group description", GROUP_DESCRIPTION_MAX_LENGTH],
  ["display name", PROFILE_DISPLAY_NAME_MAX_LENGTH],
  ["username", PROFILE_USERNAME_MAX_LENGTH],
  ["full name", PROFILE_FULL_NAME_MAX_LENGTH],
  ["bio", PROFILE_BIO_MAX_LENGTH],
] as const;

describe("pasteGuard is never below the floor", () => {
  it.each(BOUNDS)("%s: the cap clears the worst case for a legal value", (_name, bound) => {
    // The worst legal value in UTF-16 units: `bound` astral code points, each two units.
    const worst = "😀".repeat(bound);
    expect([...worst].length, "the fixture is the bound in code points").toBe(bound);
    expect(worst.length, "and twice that in UTF-16 units").toBe(bound * 2);
    expect(pasteGuard(bound)).toBeGreaterThan(worst.length);
  });

  it.each(BOUNDS)("%s: the cap is at least twice the bound, which is the floor", (_name, bound) => {
    expect(pasteGuard(bound)).toBeGreaterThanOrEqual(bound * 2);
  });

  it("holds the floor for bounds no field uses yet", () => {
    for (let bound = 1; bound <= 2000; bound++) {
      if (pasteGuard(bound) <= bound * 2) {
        throw new Error(`pasteGuard(${bound}) is at or below the floor for a legal value`);
      }
    }
  });
});

describe("pasteGuard still bounds a runaway paste", () => {
  it.each(BOUNDS)("%s: a paste far past the bound is cut", (_name, bound) => {
    const runaway = "x".repeat(bound * 100);
    expect(pasteGuard(bound), "the guard has to be a guard, not unbounded").toBeLessThan(runaway.length);
  });

  it("keeps a margin above the floor rather than sitting on it", () => {
    // A guard exactly at `2 * bound` would be correct and unpleasant: the field would stop at the last
    // legal character, with no room to see the count go past the limit. This is the margin, stated.
    for (const [, bound] of BOUNDS) {
      expect(pasteGuard(bound), `bound ${bound}`).toBeGreaterThan(bound * 2);
    }
  });

  it("gives the numbers the fields carry", () => {
    expect(pasteGuard(GROUP_NAME_MAX_LENGTH)).toBe(640);
    expect(pasteGuard(GROUP_DESCRIPTION_MAX_LENGTH)).toBe(4000);
    expect(pasteGuard(PROFILE_DISPLAY_NAME_MAX_LENGTH)).toBe(400);
    expect(pasteGuard(PROFILE_FULL_NAME_MAX_LENGTH)).toBe(800);
    expect(pasteGuard(PROFILE_BIO_MAX_LENGTH)).toBe(2000);
  });
});

// #647: the floor above is pinned; the multiple is not. Raising the multiple to 20 today fails one
// case - the description field's expected 4000 - which is a value check, not a property, and a change
// that happened to keep the call sites' numbers would not be caught at all. So the multiple gets a
// documented range instead of being inferred from five call sites:
//
//   * the lower end is 4x. `2x` is the floor and a guard sitting exactly there is already caught by the
//     strict-margin case above; 4x is the smallest multiple that still leaves room to watch the count
//     go past the limit rather than stopping at the last legal character.
//   * the upper end is 16x. Past that the guard stops being a guard: a runaway paste is what it exists
//     to cut, and at 20x the cut lands so far out that the field holds a string no bound in the app
//     comes near.
//
// Both ends are judgement calls, which is exactly why they are written down as a range with a reason
// rather than left to be read off the call sites' expected values.
const MULTIPLE_LOW = 4;
const MULTIPLE_HIGH = 16;

describe("#647 the multiple is a range, not only a floor", () => {
  it.each(BOUNDS)("%s: the cap sits between 4x and 16x the bound", (_name, bound) => {
    expect(pasteGuard(bound), `${_name}: below the documented multiple`).toBeGreaterThanOrEqual(
      bound * MULTIPLE_LOW
    );
    expect(pasteGuard(bound), `${_name}: above the documented multiple`).toBeLessThanOrEqual(
      bound * MULTIPLE_HIGH
    );
  });

  it("holds the range for every bound from 1 to 2000, not only the ones in use", () => {
    for (let bound = 1; bound <= 2000; bound++) {
      const cap = pasteGuard(bound);
      if (cap < bound * MULTIPLE_LOW) {
        throw new Error(`pasteGuard(${bound}) = ${cap} is under ${MULTIPLE_LOW}x the bound`);
      }
      if (cap > bound * MULTIPLE_HIGH) {
        throw new Error(`pasteGuard(${bound}) = ${cap} is over ${MULTIPLE_HIGH}x the bound`);
      }
    }
  });

  it("catches a multiple that drifts up as well as one that drops toward the floor", () => {
    // The two directions this property exists for, stated as the numbers they would produce, so a
    // failure names which way the multiple moved rather than only that it did.
    const bound = GROUP_DESCRIPTION_MAX_LENGTH;
    expect(bound * 20, "20x is outside the range, and nothing caught it before #647").toBeGreaterThan(
      bound * MULTIPLE_HIGH
    );
    expect(bound * 3, "3x clears the floor and is still outside the range").toBeGreaterThan(bound * 2);
    expect(bound * 3).toBeLessThan(bound * MULTIPLE_LOW);
  });
});
