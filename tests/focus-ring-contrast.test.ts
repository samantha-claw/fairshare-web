// Stage 4 slice 2, second pass on #358. The monochrome sweep removed the app's palette from five
// files, and in doing so it replaced focus rings with tokens chosen for hue rather than for
// contrast: `ring-border-2` (#D1D1D1) on a white field is 1.53:1 and `ring-negative/20` is about
// 1.3:1. A colour-family matcher cannot see that, because both are the app's own greys and both are
// monochrome. A focus ring is the only thing a keyboard user navigates by, so this file measures
// what a person sees: the contrast of each focus indicator against the surface it sits on, in both
// themes, against the WCAG 2.4.11 threshold of 3:1.
//
// What it covers: every `focus:ring-*` and `focus:border-*` token in the five files this slice owns.
// What it does not cover: the rest of the app. `ring-border` is used app-wide and is weak there too;
// that is a separate sweep, and this file would report it the moment those files join the list.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const FILES = [
  "app/[locale]/dashboard/groups/new/page.tsx",
  "app/[locale]/dashboard/groups/[id]/_components/add-member-modal.tsx",
  "app/[locale]/dashboard/groups/[id]/_components/settings-modal.tsx",
  "app/[locale]/dashboard/groups/[id]/_components/members-card.tsx",
  "app/[locale]/dashboard/groups/[id]/_components/members-tab.tsx",
];

/** The surfaces a field or button in these files can sit on. */
const BACKGROUNDS = ["surface", "surface-2"] as const;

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
  const light = grab(rootBlock);
  const dark = { ...light, ...grab(darkBlock) }; // html.dark inherits anything it does not override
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

/** WCAG 2.x contrast ratio, rounded to two decimals. */
function contrast(fg: string, bg: string): number {
  const a = luminance(fg);
  const b = luminance(bg);
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

/** Every focus ring/border token used in a file, with the line it is on. */
function focusTokens(source: string): { token: string; line: number; raw: string }[] {
  const found: { token: string; line: number; raw: string }[] = [];
  const lines = source.split("\n");
  lines.forEach((text, i) => {
    for (const m of text.matchAll(/focus:(ring|border)-([a-z0-9][a-z0-9-]*)(\/\d+)?/g)) {
      // `ring-1` / `ring-2` are widths, not colours.
      if (m[1] === "ring" && /^\d+$/.test(m[2])) continue;
      found.push({ token: m[2], line: i + 1, raw: m[0] + (m[3] ?? "") });
    }
  });
  return found;
}

const { light, dark } = readPalette();

describe("focus indicators keep enough contrast to be seen", () => {
  it("the palette this test reads is the real one", () => {
    // A silent parse failure would make every ratio below vacuous, so pin the tokens the assertions
    // depend on to the values in globals.css.
    expect(light.surface).toBe("#FFFFFF");
    expect(light["surface-2"]).toBe("#F7F7F7");
    expect(light["text-secondary"]).toBe("#666666");
    expect(light.negative).toBe("#DC2626");
    expect(dark.surface).toBe("#1C1C1C");
    expect(dark["surface-2"]).toBe("#222222");
    expect(dark["text-secondary"]).toBe("#888888");
  });

  it("uses no opacity modifier on a focus ring", () => {
    // `ring-negative/20` is the shape that produced 1.3:1: a 20% wash of the right hue is still a
    // nearly invisible ring. Translucency has to be measured against whatever ends up behind it,
    // and nothing in this slice does that, so the rule is simply: no modifier on a focus ring.
    const offenders = FILES.flatMap((file) => {
      const source = readFileSync(join(ROOT, file), "utf8");
      return focusTokens(source)
        .filter((t) => t.raw.includes("/"))
        .map((t) => `${file}:${t.line} ${t.raw}`);
    });
    expect(offenders).toEqual([]);
  });

  for (const file of FILES) {
    it(`${file.split("/").pop()} focuses with at least 3:1 in both themes`, () => {
      const source = readFileSync(join(ROOT, file), "utf8");
      const tokens = focusTokens(source);
      const failures: string[] = [];
      for (const { token, line, raw } of tokens) {
        for (const theme of ["light", "dark"] as const) {
          const palette = theme === "light" ? light : dark;
          const fg = palette[token];
          if (!fg) {
            failures.push(`${line} ${raw}: no --${token} token in ${theme} theme`);
            continue;
          }
          for (const bgToken of BACKGROUNDS) {
            const ratio = contrast(fg, palette[bgToken]);
            if (ratio < 3) {
              failures.push(
                `${line} ${raw} on bg-${bgToken} (${theme}): ${fg} vs ${palette[bgToken]} = ${ratio}:1, below 3:1`,
              );
            }
          }
        }
      }
      expect(failures).toEqual([]);
    });
  }

  it("the tokens this fix chose clear the line, and border-2 does not", () => {
    // The measured numbers, so a future reader sees why these tokens and not `border-2`.
    expect(contrast(light["text-secondary"], light.surface)).toBeGreaterThanOrEqual(3);
    expect(contrast(dark["text-secondary"], dark.surface)).toBeGreaterThanOrEqual(3);
    expect(contrast(light.negative, light.surface)).toBeGreaterThanOrEqual(3);
    expect(contrast(light["border-2"], light.surface)).toBeLessThan(3);
    expect(contrast(dark["border-2"], dark.surface)).toBeLessThan(3);
  });
});
