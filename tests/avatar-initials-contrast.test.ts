// @vitest-environment node
// #399 protected the initials of an avatar whose disc kept a *fixed* pale gradient: a fixed background
// needs a fixed ink, because `text-text-primary` flips with the theme and measured 1.07:1 on a pale
// blue disc in dark mode.
//
// #661 removed that disc. The avatar is now `bg-surface-2` with `text-text-primary`, which is a token
// pair: both sides move with the theme, so the question is not "is the ink fixed" but "does the pair
// still clear 4.5:1 in both themes". This keeps the guard and changes the rule it enforces, rather
// than deleting the guard along with the disc it was written for.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const SOURCE = readFileSync(
  join(ROOT, "app/[locale]/dashboard/profile/_components/profile-info-card.tsx"),
  "utf8"
);

/** The avatar disc's class string, as written. */
function avatarClass(): string {
  const match = SOURCE.match(/className="[^"]*rounded-full bg-surface-2[^"]*"/);
  if (!match) throw new Error("avatar disc not found in profile-info-card.tsx");
  return match[0];
}

/** The token values the class names resolve to, read from the stylesheet rather than guessed. */
const CSS = readFileSync(join(ROOT, "app/[locale]/globals.css"), "utf8");

function token(name: string, dark = false): string {
  const scope = dark ? CSS.slice(CSS.indexOf("html.dark {")) : CSS.slice(0, CSS.indexOf("html.dark {"));
  const match = scope.match(new RegExp(`--${name}:\\s*(#[0-9A-Fa-f]{6})`));
  if (!match) throw new Error(`token --${name} (dark=${dark}) not found in globals.css`);
  return match[1];
}

function rgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((value) => {
    const s = value / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("#661 the avatar's initials are a token pair that clears 4.5:1 in both themes", () => {
  it("puts the initials on the neutral surface in the theme's own ink", () => {
    const cls = avatarClass();
    expect(cls, "the disc is the app's neutral surface").toContain("bg-surface-2");
    expect(cls, "and the ink is the theme's primary text").toContain("text-text-primary");
    // No fixed palette on the disc any more: that was the decoration #661 removed.
    expect(cls).not.toMatch(/from-(blue|indigo)-/);
    expect(cls).not.toMatch(/bg-gradient/);
  });

  it("clears 4.5:1 in the light theme", () => {
    const ratio = contrast(token("text-primary"), token("surface-2"));
    expect(ratio, `text-primary on surface-2 (light) measured ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
  });

  it("clears 4.5:1 in the dark theme", () => {
    const ratio = contrast(token("text-primary", true), token("surface-2", true));
    expect(ratio, `text-primary on surface-2 (dark) measured ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
  });
});
