// @vitest-environment node
// #461: `dark:` must follow the app's own theme switch, not the operating system.
//
// Tailwind v4's default `dark` variant is `@media (prefers-color-scheme: dark)`, while this app flips
// its tokens on `html.dark`. If nothing declares the variant against the class, the two switches
// disagree: with the OS dark and the app light, every `dark:` utility applies to a light surface
// (measured 1.94:1 on a light chip), and with the OS light and the app dark none of them apply
// (measured 3.18:1 on a dark one).
//
// So the assertion is not that a line of CSS contains a string - a declaration moved somewhere
// Tailwind ignores would still pass that. It compiles the app's real stylesheet through the same
// PostCSS pipeline the build uses and reads the output: no media query, and the dark utilities
// scoped to the class. Delete the `@custom-variant` line and both assertions fail.
import { describe, expect, it } from "vitest";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const GLOBALS = join(ROOT, "app/[locale]/globals.css");

async function compileGlobals(): Promise<string> {
    const css = readFileSync(GLOBALS, "utf8");
    const result = await postcss([tailwind({ base: ROOT })]).process(css, { from: GLOBALS });
    return result.css;
}

describe("#461 the dark variant follows the class the app sets", () => {
    it("compiles the app's stylesheet with no prefers-color-scheme dark rules", async () => {
        const out = await compileGlobals();

        // The whole point: the operating system must not be able to choose a colour here. If a future
        // change needs a genuine OS-level rule it belongs in its own media query with a reason, and
        // this assertion is where that conversation happens.
        expect(out).not.toContain("prefers-color-scheme");

        // And the dark utilities exist, scoped to the class rather than dropped.
        expect(out).toMatch(/:where\(\.dark, \.dark \*\)/);
    }, 60_000);

    it("scopes a dark utility to the class in the emitted rule", async () => {
        const out = await compileGlobals();

        // The exact rule from #448's call sites, so this fails if the variant is removed from under
        // utilities that are actually used rather than from under a probe nobody renders.
        expect(out).toMatch(/\.dark\\:text-emerald-400\s*\{\s*&:where\(\.dark, \.dark \*\)\s*\{/);
    }, 60_000);
});
