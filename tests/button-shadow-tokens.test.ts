// Stage 4 slice 0. The primitive's variants carried `shadow-button` and `shadow-button-primary` for
// three variants while the theme defined no `--shadow-*` token at all, so both classes compiled to
// nothing. That is invisible in review: the class string looks like a design decision and the
// browser silently ignores it.
//
// This asserts the invariant rather than the current strings: every shadow utility the primitive
// uses has to name a token the theme actually defines.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const buttonSource = readFileSync(join(root, "components/ui/button.tsx"), "utf8");
// Comments are stripped first: this file's own comments name the classes being removed, and a scan
// that read them would fail on its own explanation rather than on the code.
const button = buttonSource
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^\s*\/\/.*$/gm, "");
const theme = readFileSync(join(root, "app/[locale]/globals.css"), "utf8");

describe("the button primitive only names shadow tokens the theme defines", () => {
  it("has no shadow utility without a matching --shadow-* token", () => {
    const used = new Set(button.match(/\bshadow-[a-z0-9-]+\b/g) ?? []);
    // Tailwind's own scale is not a theme token: these are built in and always resolve.
    const BUILT_IN = new Set(["shadow-sm", "shadow-md", "shadow-lg", "shadow-xl", "shadow-2xl", "shadow-inner", "shadow-none"]);
    const defined = new Set(
      (theme.match(/--shadow-[a-z0-9-]+/g) ?? []).map((t) => t.replace("--shadow-", "shadow-"))
    );

    const undefinedTokens = [...used].filter((c) => !BUILT_IN.has(c) && !defined.has(c));
    expect(
      undefinedTokens,
      `these shadow classes name tokens the theme does not define, so they render nothing: ${undefinedTokens.join(", ")}`
    ).toEqual([]);
  });
});
