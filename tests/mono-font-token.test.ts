// @vitest-environment node
// #664: the theme's `--font-mono` read `var(--font-geist-mono)`, and nothing ever defined that variable,
// so every `font-mono` declaration was invalid at computed-value time and dropped - in both locales, and
// silently, because a dropped declaration paints the inherited face rather than an obvious wrong one.
//
// The E2E case now catches that by measuring painted digits, but only after a build and a browser. This
// reads the two files that have to agree and fails in a second when they do not: the token in
// `globals.css` and the variables the font loaders in `app/layout.tsx` actually define.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const globals = () => readFileSync(resolve(process.cwd(), "app/[locale]/globals.css"), "utf8");
const layout = () => readFileSync(resolve(process.cwd(), "app/layout.tsx"), "utf8");

/** The value of `--font-mono` inside the `@theme inline` block. */
function monoToken(css: string): string {
  const start = css.indexOf("@theme inline");
  if (start < 0) throw new Error("no @theme inline block in globals.css");
  const theme = css.slice(start, css.indexOf("}", start));
  const match = /--font-mono:\s*([^;]+);/.exec(theme);
  if (!match) throw new Error("no --font-mono in the @theme inline block");
  return match[1].trim();
}

/** Every `variable: "--x"` the layout hands a next/font loader. */
function layoutFontVariables(source: string): string[] {
  return [...source.matchAll(/variable:\s*"(--[a-z-]+)"/g)].map((match) => match[1]);
}

describe("#664 the mono token names a face the layout actually loads", () => {
  it("references only --font-* variables the layout defines", () => {
    const token = monoToken(globals());
    const referenced = [...token.matchAll(/var\((--font-[a-z-]+)\)/g)].map((match) => match[1]);
    const defined = layoutFontVariables(layout());

    expect(referenced.length, `--font-mono is ${token}, which references no loaded face`).toBeGreaterThan(0);
    for (const name of referenced) {
      expect(
        defined,
        `${name} is referenced by --font-mono but no font loader in app/layout.tsx defines it, so the declaration is dropped`
      ).toContain(name);
    }
  });

  it("keeps a real monospace family after the variables, so a missing file still degrades to monospace", () => {
    const token = monoToken(globals());
    const fallbacks = token
      .replace(/var\([^)]*\)/g, "")
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);

    expect(
      fallbacks.length,
      `--font-mono is ${token}: with no fallback family, a font that fails to load paints the text face`
    ).toBeGreaterThan(0);
    expect(
      fallbacks.some((family) => /mono|menlo|consolas|courier/i.test(family)),
      `--font-mono falls back to ${fallbacks.join(", ")}, which names no monospace family`
    ).toBe(true);
  });
});
