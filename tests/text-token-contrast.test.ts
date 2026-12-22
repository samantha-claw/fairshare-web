// @vitest-environment node
// The text tokens carry body copy, so both have to clear 4.5:1 on every surface they actually sit on.
// Tertiary used to be #999999 light / #555555 dark, which measured 2.52:1 and 2.07:1 at worst: the
// Settled pill, the masked balance and the "(you)" tag were all below the line. Secondary was already
// under it in dark (4.35:1 on --positive-bg). Both moved, and the step between them compressed from
// 20 L* to 5-7 L*, which is the cost of the floor.
//
// The surfaces are the ones the tokens actually land on, found by grepping the call sites:
// --surface, --surface-2, the 50% --surface-2 tint, and the --positive-bg / --negative-bg washes.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();

function readTokens(): Record<string, string> {
  // Comments first: the palette's own comments mention token names with colons after them, and a
  // naive match reads "--surface: --surface-2, the 50% ..." as a value.
  const css = readFileSync(join(ROOT, "app/[locale]/globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

  // Find a selector's blocks by its braces, not by the first place its text appears. `@custom-variant
  // dark (&:where(.dark, .dark *))` mentions `.dark` above `:root`, so slicing from `indexOf(".dark")`
  // cut the light block to nothing and read the rest of the file as the dark one (#461).
  const blocks = (selector: string): string[] => {
    const out: string[] = [];
    const pattern = new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\{", "g");
    for (const match of css.matchAll(pattern)) {
      let i = (match.index ?? 0) + match[0].length;
      const start = i;
      let depth = 1;
      while (i < css.length && depth > 0) {
        if (css[i] === "{") depth += 1;
        else if (css[i] === "}") depth -= 1;
        i += 1;
      }
      out.push(css.slice(start, i - 1));
    }
    return out;
  };

  const parse = (block: string) => {
    const out: Record<string, string> = {};
    for (const m of block.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim();
    return out;
  };

  const light = blocks(":root").join("\n");
  const dark = blocks("html.dark").join("\n");
  if (!light) throw new Error("no :root block found in globals.css");
  if (!dark) throw new Error("no html.dark block found in globals.css");

  // The dark block redefines only what changes and points the rest at the light values through
  // `var(--x)`, so resolve both before anything is measured.
  const root = parse(light);
  const merged = { ...root, ...parse(dark) };
  const resolve = (value: string): string => {
    let current = value;
    for (let depth = 0; depth < 5 && current.startsWith("var("); depth += 1) {
      const name = current.slice(6, -1).trim().replace(/^--/, "");
      const next = merged[name];
      if (next === undefined) return current;
      current = next;
    }
    return current;
  };

  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(root)) out[`light.${name}`] = resolve(value);
  for (const [name, value] of Object.entries(merged)) out[`dark.${name}`] = resolve(value);
  return out;
}

function rgb(value: string): [number, number, number] {
  if (value.startsWith("#")) {
    const hex = value.slice(1);
    return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
  }
  const m = value.match(/rgba?\(([^)]+)\)/);
  if (!m) throw new Error(`unreadable colour: ${value}`);
  const parts = m[1].split(",").map((n) => Number(n.trim()));
  return [parts[0], parts[1], parts[2]];
}

function alpha(value: string): number {
  const m = value.match(/rgba\(([^)]+)\)/);
  if (!m) return 1;
  const parts = m[1].split(",").map((n) => Number(n.trim()));
  return parts.length > 3 ? parts[3] : 1;
}

function blend(fg: string, bg: string): [number, number, number] {
  const f = rgb(fg);
  const b = rgb(bg);
  const a = alpha(fg);
  return [0, 1, 2].map((i) => Math.round(f[i] * a + b[i] * (1 - a))) as [number, number, number];
}

function luminance(colour: string | [number, number, number]): number {
  const channels = typeof colour === "string" ? rgb(colour) : colour;
  const [r, g, b] = channels.map((value) => {
    const s = value / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string | [number, number, number], b: string | [number, number, number]): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const tokens = readTokens();

/** Every surface a text token sits on, per theme, as the colour actually painted. */
function surfaces(theme: "light" | "dark"): Record<string, string | [number, number, number]> {
  const surface = tokens[`${theme}.surface`];
  return {
    "surface": surface,
    "surface-2": tokens[`${theme}.surface-2`],
    "surface-2/50": blend(tokens[`${theme}.surface-2`], surface),
    "positive-bg": blend(tokens[`${theme}.positive-bg`], surface),
    "negative-bg": blend(tokens[`${theme}.negative-bg`], surface),
  };
}

describe("the text tokens clear 4.5:1 on every surface they sit on", () => {
  for (const theme of ["light", "dark"] as const) {
    for (const token of ["text-secondary", "text-tertiary"] as const) {
      it(`${theme} --${token}`, () => {
        const value = tokens[`${theme}.${token}`];
        const failing: string[] = [];
        for (const [name, background] of Object.entries(surfaces(theme))) {
          const ratio = contrast(value, background);
          if (ratio < 4.5) failing.push(`${name} ${ratio.toFixed(2)}`);
        }
        expect(failing, `${theme} --${token} (${value}) under 4.5 on: ${failing.join(", ")}`).toEqual([]);
      });
    }
  }

  it("keeps a visible step from secondary down to tertiary, in both themes", () => {
    for (const theme of ["light", "dark"] as const) {
      const secondary = luminance(tokens[`${theme}.text-secondary`]);
      const tertiary = luminance(tokens[`${theme}.text-tertiary`]);
      // Tertiary is the dimmer of the two: on a light background that means a higher luminance value,
      // on a dark one a lower. Either way the two must not be the same colour.
      expect(secondary === tertiary, `${theme} secondary and tertiary are the same`).toBe(false);
    }
  });

  it("reads the real palette, not a stale copy", () => {
    expect(tokens["light.text-tertiary"]).toBe("#6B6B6B");
    expect(tokens["dark.text-tertiary"]).toBe("#929292");
    expect(tokens["light.surface"]).toBe("#FFFFFF");
  });
});
