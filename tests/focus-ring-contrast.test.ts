// #359. Thirty-five focus rings on the auth and settings forms sat below the WCAG 2.4.11 threshold
// and eight fields rendered no focus state at all. The rings were the app's own border grey at 30%
// opacity (`ring-border/30`, 1.07:1) or at full strength (`ring-border`, 1.27:1), which is the same
// colour as the field they are drawn around; the eight had `border-border-border-2` and
// `ring-border-border`, utilities that name colours no theme defines, so nothing was generated.
//
// A colour-family matcher cannot see any of that. This file measures what a person sees: the
// contrast of every focus ring against the surface it sits on, in both themes, at 3:1.
//
// #375 adds the other half: the global `*:focus-visible` outline, which is the only focus indicator on
// every control that sets no ring of its own. It borrowed `--border-2`, a border grey at 1.26:1 in
// dark and 1.53:1 in light, so the app-wide indicator was invisible while every ring this file
// measured was fine. jsdom applies no cascade from globals.css, so the case below reads the rule and
// resolves the token it names - the same fact as a computed outline, one step earlier.
//
// What it covers: the nine files #359 names and three of the five group files #358 sweeps - twelve in
// all, and twelve that actually contain a focus ring to measure. The union of the two copies that
// were written in parallel kept every file either change fixed, but two of the five had no focus
// utility at all: `members-card.tsx` and `members-tab.tsx` rely on the browser's own focus outline
// because nothing in them removes it, so a per-file test over them asserted an empty list against an
// empty list. They are not listed, and the guard below fails the run if any listed file ever goes
// quiet the same way. What this file does not cover: the pre-existing `focus:ring-blue-500` on the
// settle modal's amount field, which passes at 3.68:1 and is left for a deliberate replacement
// rather than this sweep.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const FILES = [
  "app/[locale]/(auth)/register/page.tsx",
  "app/[locale]/(auth)/login/page.tsx",
  "app/[locale]/(auth)/forgot-password/page.tsx",
  "app/[locale]/dashboard/profile/edit/page.tsx",
  "app/[locale]/dashboard/settings/page.tsx",
  "app/[locale]/dashboard/groups/[id]/_components/settle-modal.tsx",
  "app/[locale]/dashboard/friends/page.tsx",
  "app/[locale]/dashboard/friends/add/page.tsx",
  "app/[locale]/dashboard/friends/_components/add-friend-search.tsx",
  // #358's group files, kept when the two copies were merged: nothing else measures these.
  // `members-card.tsx` and `members-tab.tsx` are deliberately absent - they contain no focus utility
  // and keep the browser's outline, so listing them measured nothing. If either ever gains one,
  // or removes the outline, it belongs back in this list.
  "app/[locale]/dashboard/groups/new/page.tsx",
  "app/[locale]/dashboard/groups/[id]/_components/add-member-modal.tsx",
  "app/[locale]/dashboard/groups/[id]/_components/settings-modal.tsx",
];

/** The surfaces a field in these files can sit on. */
const BACKGROUNDS = ["surface", "surface-2"] as const;

/**
 * Palette colours still used as focus rings, at Tailwind's own values. Everything else comes from
 * globals.css. `amber-500` is deliberately absent: at 2.15:1 on white it cannot carry a focus ring,
 * which is why the checking state uses `amber-700` (5.02:1 on white, 3.39:1 on the dark surface).
 */
const PALETTE: Record<string, string> = {
  "blue-500": "#3B82F6",
  "amber-700": "#B45309",
};

type Palette = Record<string, string>;

function readPalette(): { light: Palette; dark: Palette } {
  const css = readFileSync(join(ROOT, "app/[locale]/globals.css"), "utf8");
  const grab = (block: string): Palette => {
    const out: Palette = {};
    for (const m of block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\b/g)) out[m[1]] = m[2];
    return out;
  };
  const rootBlock = css.slice(css.indexOf(":root {"), css.indexOf("html.dark {"));
  const darkBlock = css.slice(css.indexOf("html.dark {"), css.indexOf("@theme inline"));
  const light = { ...PALETTE, ...grab(rootBlock) };
  const dark = { ...light, ...grab(darkBlock) }; // html.dark inherits what it does not override
  return { light, dark };
}

function channel(v: number): number {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const n = parseInt(hex.replace("#", ""), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

function contrast(fg: string, bg: string): number {
  const a = luminance(fg);
  const b = luminance(bg);
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

function focusTokens(source: string): { kind: string; token: string; line: number; raw: string }[] {
  const found: { kind: string; token: string; line: number; raw: string }[] = [];
  source.split("\n").forEach((text, i) => {
    for (const m of text.matchAll(/focus:(ring|border)-([a-z0-9][a-z0-9-]*)(\/\d+)?/g)) {
      if (m[1] === "ring" && /^\d+$/.test(m[2])) continue; // ring widths
      found.push({ kind: m[1], token: m[2], line: i + 1, raw: m[0] + (m[3] ?? "") });
    }
  });
  return found;
}

const { light, dark } = readPalette();

describe("focus rings on the auth, settings and group forms are visible", () => {
  it("the palette this test reads is the real one", () => {
    expect(light.surface).toBe("#FFFFFF");
    expect(light["surface-2"]).toBe("#F7F7F7");
    expect(light["text-secondary"]).toBe("#666666");
    expect(light.negative).toBe("#DC2626");
    expect(light.positive).toBe("#16A34A");
    expect(dark.surface).toBe("#1C1C1C");
    expect(dark["surface-2"]).toBe("#222222");
    expect(dark["text-secondary"]).toBe("#888888");
  });

  it("uses no opacity modifier on a focus ring", () => {
    const offenders = FILES.flatMap((file) =>
      focusTokens(readFileSync(join(ROOT, file), "utf8"))
        .filter((t) => t.kind === "ring" && t.raw.includes("/"))
        .map((t) => `${file}:${t.line} ${t.raw}`),
    );
    expect(offenders).toEqual([]);
  });

  it("gives every focused field a ring, so no border has to carry the signal alone", () => {
    // `friends/page.tsx` was the last field with a focus border and no ring: on a keyboard it showed
    // a border 1.53:1 away from the unfocused one and nothing else.
    const offenders = FILES.flatMap((file) =>
      readFileSync(join(ROOT, file), "utf8")
        .split("\n")
        .map((text, i) => ({ text, line: i + 1 }))
        .filter(({ text }) => text.includes("focus:border-") && !text.includes("focus:ring-"))
        .map(({ line }) => `${file}:${line}`),
    );
    expect(offenders).toEqual([]);
  });

  it("every listed file has a focus ring to measure, so no entry can pass over an empty set", () => {
    // A file listed here that contains no focus utility makes its own test vacuous: an empty list of
    // failures over an empty list of tokens. Two entries sat like that in the union of #358 and #359
    // until this guard existed, while the header said fourteen files were measured.
    const silent = FILES.filter((file) => {
      const source = readFileSync(join(ROOT, file), "utf8");
      return focusTokens(source).filter((token) => token.kind === "ring").length === 0;
    });
    expect(silent).toEqual([]);
  });

  for (const file of FILES) {
    it(`${file.split("/").slice(-2).join("/")} clears 3:1 in both themes`, () => {
      const failures: string[] = [];
      for (const { kind, token, line, raw } of focusTokens(readFileSync(join(ROOT, file), "utf8"))) {
        if (kind !== "ring") continue; // the ring is the indicator; borders are checked by the rule above
        for (const theme of ["light", "dark"] as const) {
          const palette = theme === "light" ? light : dark;
          const fg = palette[token];
          if (!fg) {
            failures.push(`${line} ${raw}: no --${token} in ${theme} theme`);
            continue;
          }
          for (const bgToken of BACKGROUNDS) {
            const ratio = contrast(fg, palette[bgToken]);
            if (ratio < 3) {
              failures.push(`${line} ${raw} on bg-${bgToken} (${theme}): ${fg} vs ${palette[bgToken]} = ${ratio}:1`);
            }
          }
        }
      }
      expect(failures).toEqual([]);
    });
  }

  it("the global focus outline names a focus token rather than a border colour (#375)", () => {
    // The rule, not a class assertion: whatever it points at is what a keyboard user sees on every
    // control that sets no ring, so it has to be a token that was chosen for focus.
    const css = readFileSync(join(ROOT, "app/[locale]/globals.css"), "utf8");
    const rule = css.match(/\*:focus-visible\s*\{[^}]*\}/);
    expect(rule, "globals.css has no *:focus-visible rule").toBeTruthy();

    const outline = rule![0].match(/outline:\s*([^;]+);/);
    expect(outline, "the *:focus-visible rule sets no outline").toBeTruthy();
    expect(outline![1].trim()).toMatch(/^2px solid var\(--focus-ring\)$/);
  });

  it("the global focus outline clears 3:1 on every surface it can be drawn on (#375)", () => {
    const failures: string[] = [];
    for (const theme of ["light", "dark"] as const) {
      const palette = theme === "light" ? light : dark;
      const fg = palette["focus-ring"];
      if (!fg) {
        failures.push(`no --focus-ring in ${theme} theme`);
        continue;
      }
      // Every surface a focused control can sit on, including the page background the outline is
      // drawn against wherever it is not inside a card.
      for (const bgToken of ["background", ...BACKGROUNDS]) {
        const ratio = contrast(fg, palette[bgToken]);
        if (ratio < 3) {
          failures.push(`${theme}: --focus-ring ${fg} on --${bgToken} ${palette[bgToken]} = ${ratio}:1`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("the border token the outline used to borrow does not clear the line (#375)", () => {
    // This is why the outline has its own token: the two themes' border greys are what it used to be
    // drawn in, and neither can carry a focus indicator.
    expect(contrast(light["border-2"], light.surface)).toBeLessThan(3);
    expect(contrast(dark["border-2"], dark.surface)).toBeLessThan(3);
    expect(contrast(light["border-2"], light.background)).toBeLessThan(3);
    expect(contrast(dark["border-2"], dark.background)).toBeLessThan(3);
  });

  it("the rings this fix chose clear the line and the ones it replaced do not", () => {
    expect(contrast(light["text-secondary"], light.surface)).toBeGreaterThanOrEqual(3);
    expect(contrast(dark["text-secondary"], dark.surface)).toBeGreaterThanOrEqual(3);
    expect(contrast(light.negative, light.surface)).toBeGreaterThanOrEqual(3);
    expect(contrast(light.positive, light.surface)).toBeGreaterThanOrEqual(3);
    expect(contrast(PALETTE["amber-700"], light.surface)).toBeGreaterThanOrEqual(3);
    expect(contrast(dark["border"], dark.surface)).toBeLessThan(3);
    expect(contrast(light.border, light.surface)).toBeLessThan(3);
  });
});
