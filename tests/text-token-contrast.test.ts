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
import { readFileSync, readdirSync } from "node:fs";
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

describe("the two pairs the contrast issues measured", () => {
  it.each(["light", "dark"] as const)("#385 the error banner's copy clears 4.5:1 on its own wash in %s", (theme) => {
    // The banner paints --negative-bg over the page, so the copy sits on the wash, not on --surface.
    // At #DC2626 that was 4.28:1 in light while every other site on the page cleared the floor.
    const banner = blend(tokens[`${theme}.negative-bg`], tokens[`${theme}.surface`]);
    const ratio = contrast(tokens[`${theme}.text-danger`], banner);
    expect(ratio, `${theme} --text-danger on --negative-bg`).toBeGreaterThanOrEqual(4.5);
  });

  it("#385 pins the value the measurement chose", () => {
    // #B91C1C is 5.73:1 on the banner, 6.47:1 on white, 6.04:1 on --surface-2. Pinned so a later
    // token tidy-up cannot drift it back under the floor without this failing first.
    expect(tokens["light.text-danger"]).toBe("#B91C1C");
    expect(tokens["dark.text-danger"]).toBe("#F87171");
  });

  it.each(["light", "dark"] as const)("#437 the friend card's action button clears 4.5:1 in %s", (theme) => {
    // `bg-text-primary text-background` is the pair the card's View Profile button uses now. It used
    // `bg-foreground`, which generated no background at all, leaving the label at 1.07:1 in light.
    const ratio = contrast(tokens[`${theme}.text-primary`], tokens[`${theme}.background`]);
    expect(ratio, `${theme} --text-primary on --background`).toBeGreaterThanOrEqual(4.5);
  });
});

describe("every colour utility names a colour the theme defines", () => {
  // #437: the friend card's View Profile button was `bg-foreground text-background`. The theme
  // bridge defines no `--color-foreground`, so `bg-foreground` generated no CSS at all: the button
  // had a transparent background and the label measured 1.07:1 in light, ~1.0:1 in dark. A class
  // that produces nothing is invisible in review and in tests, and it fails the same way in both
  // themes, so it is checked here rather than one site at a time.
  //
  // The rule: a `bg-`/`text-`/`border-`/`ring-`/`from-`/`via-`/`to-`/`divide-`/`shadow-` utility
  // whose name is a colour must name one this file's theme bridge defines, a Tailwind palette
  // scale, or a CSS-wide colour keyword. Anything else compiles to nothing.
  const ROOT = process.cwd();
  const css = readFileSync(join(ROOT, "app/[locale]/globals.css"), "utf8");
  const defined = new Set([...css.matchAll(/--color-([a-z0-9-]+):/g)].map((m) => m[1]));

  const PALETTE =
    /^(?:red|rose|amber|emerald|green|blue|indigo|purple|pink|orange|yellow|teal|cyan|sky|violet|fuchsia|lime|slate|gray|zinc|neutral|stone)(?:-\d{2,3})?$/;
  const KEYWORD = new Set(["white", "black", "transparent", "current", "inherit"]);

  // Names that are not colours at all: sizes, directions, alignment, and the rest of the utilities
  // that share these prefixes. Listing them is what keeps this check about colour rather than about
  // every class in the app.
  const NOT_A_COLOUR = new Set([
    "xs", "sm", "base", "lg", "xl", "2xl", "3xl", "4xl", "5xl", "6xl", "7xl", "8xl", "9xl",
    "left", "right", "center", "start", "end", "top", "bottom", "justify",
    "balance", "pretty", "wrap", "nowrap", "clip", "ellipsis",
    "solid", "dashed", "dotted", "double", "none", "auto", "full", "hidden", "collapse",
    "separate", "inner", "inset", "offset", "ring", "gradient-to-t", "gradient-to-tr",
    // widths, radii and shadow sizes share the `border-`, `ring-` and `shadow-` prefixes
    "0", "1", "2", "4", "8", "t", "b", "l", "r", "x", "y", "s", "e", "md",
    "gradient-to-r", "gradient-to-br", "gradient-to-b", "gradient-to-bl", "gradient-to-l",
    "gradient-to-tl",
  ]);

  const UTILITY = /^(?:bg|text|border|ring|from|via|to|fill|stroke|decoration|outline|divide|shadow|caret|accent)-([a-z0-9-]+?)(?:\/\d+)?$/;
  const VARIANT = /^(?:[a-z0-9-[\].%]+:)+/;

  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      const next = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(next);
      else if (entry.name.endsWith(".tsx")) files.push(next);
    }
  };
  walk("app");
  walk("components");

  it("finds no colour utility the bridge does not define", () => {
    const offenders: string[] = [];

    for (const file of files) {
      const source = readFileSync(join(ROOT, file), "utf8");
      source.split("\n").forEach((line, index) => {
        // Comments name classes they are talking about; they are not class strings.
        const trimmed = line.trim();
        if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("{/*")) return;
        for (const literal of [...line.matchAll(/"([^"]*)"|`([^`]*)`/g)]) {
          const value = literal[1] ?? literal[2] ?? "";
          for (const token of value.split(/\s+/)) {
            const bare = token.replace(VARIANT, "");
            const match = UTILITY.exec(bare);
            if (!match) continue;
            // `border-s-emerald-700` is the inline-start border colour and `border-s-4` its width: the
            // side is a position, not part of the colour's name. Without this every logical-side border
            // reads as an undefined colour, which is how #544's start edge was flagged.
            const name = bare.startsWith("border-") ? match[1].replace(/^[sexytblr]-/, "") : match[1];
            // `ring-offset-2`, `outline-offset-2` and `bg-clip-text` are widths and modes, not colours.
            if (/^(?:offset-|clip|gradient-to)/.test(name)) continue;
            if (defined.has(name) || PALETTE.test(name) || KEYWORD.has(name) || NOT_A_COLOUR.has(name)) continue;
            offenders.push(`${file}:${index + 1} ${token}`);
          }
        }
      });
    }

    expect(offenders, `colour utilities the theme does not define:\n${offenders.join("\n")}`).toEqual([]);
  });
});
