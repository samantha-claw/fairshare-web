// @vitest-environment node
// #399: the profile avatar's disc keeps a pale gradient in both themes, so its initials cannot use a
// theme token. `text-text-primary` measured 1.07:1 in dark (near-white on a pale blue disc) and looked
// broken rather than dim. The initials now use a fixed ink from the disc's own family.
//
// The guard is the rule, not the one value: whatever class is there must be a fixed colour and must
// clear 4.5:1 against both gradient stops.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const SOURCE = readFileSync(
  join(ROOT, "app/[locale]/dashboard/profile/_components/profile-header.tsx"),
  "utf8"
);

/** The avatar's disc, as the class string it is written with. */
function avatarClass(): string {
  const match = SOURCE.match(/className="[^"]*from-blue-100[^"]*"/);
  if (!match) throw new Error("avatar disc not found in profile-header.tsx");
  return match[0];
}

/** Tailwind's own values for the inks this file is allowed to use. */
const INKS: Record<string, string> = {
  "indigo-950": "#1E1B4B",
  "indigo-900": "#312E81",
  "indigo-800": "#3730A3",
  "slate-900": "#0F172A",
  "black": "#000000",
};

/** The two stops of `from-blue-100 to-indigo-100`, which do not change with the theme. */
const STOPS = { "blue-100": "#DBEAFE", "indigo-100": "#E0E7FF" };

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

describe("#399 the avatar's initials are a fixed ink that clears 4.5:1 on their own disc", () => {
  it("does not use a theme token for the initials", () => {
    // `text-text-primary`, `text-text-secondary` and `text-text-tertiary` all flip with the theme; the
    // background under them does not.
    expect(avatarClass()).not.toMatch(/text-text-/);
  });

  it("clears 4.5:1 against both gradient stops", () => {
    const classes = avatarClass();
    const ink = Object.keys(INKS).find((name) => new RegExp(`text-${name}(\\s|"|$)`).test(classes));
    expect(ink, `no known fixed ink in: ${classes}`).toBeTruthy();

    const hex = INKS[ink as string];
    for (const [name, stop] of Object.entries(STOPS)) {
      const ratio = contrast(hex, stop);
      expect(ratio, `${hex} on ${name} (${stop})`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
