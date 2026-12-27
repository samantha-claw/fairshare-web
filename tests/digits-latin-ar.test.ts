// #181: one digit convention. The Arabic locale keeps its language and its month names and loses the
// Arabic-Indic numerals, so a screen cannot show `١٢٬٣٤٥` beside `12,345` again.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { ARABIC_LATIN_DIGITS } from "@/lib/format-locale";

const ARABIC_INDIC = /[\u0660-\u0669\u06F0-\u06F9]/;

describe("#181 Arabic text keeps Latin digits", () => {
  it("names the Latin numbering system for Arabic", () => {
    // The constant is the whole API: every call site keeps its own English locale and swaps only the
    // Arabic one, so there is nothing to route through a function.
    expect(ARABIC_LATIN_DIGITS).toBe("ar-u-nu-latn");
    expect(new Intl.NumberFormat(ARABIC_LATIN_DIGITS).resolvedOptions().numberingSystem).toBe("latn");
  });

  it("formats an Arabic date with Arabic words and Latin digits", () => {
    const date = new Date("2026-03-05T12:00:00Z");
    const formatted = date.toLocaleDateString(ARABIC_LATIN_DIGITS, { year: "numeric", month: "long", day: "numeric" });
    expect(formatted).not.toMatch(ARABIC_INDIC);
    expect(formatted).toMatch(/[\u0600-\u06FF]/); // the month name is still Arabic
    expect(formatted).toContain("2026");
  });

  it("formats an Arabic number with Latin digits and an Arabic separator", () => {
    const formatted = (12345.6).toLocaleString(ARABIC_LATIN_DIGITS);
    expect(formatted).not.toMatch(ARABIC_INDIC);
    expect(formatted).toContain("12");
    expect(formatted).toContain("345");
  });
});

describe("#181 no surface asks for Arabic-Indic digits", () => {
  // The convention drifted because each component picked its own locale literal. This scans the source
  // for the one that produces Arabic-Indic digits, so the next component to reach for it fails here
  // rather than on a screenshot.
  const roots = ["app", "components", "lib", "hooks"];

  const walk = (dir: string): string[] => {
    const out: string[] = [];
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) out.push(...walk(path));
      else if (/\.(ts|tsx)$/.test(path)) out.push(path);
    }
    return out;
  };

  it("has no `ar-SA` locale literal outside a comment", () => {
    const offenders: string[] = [];
    for (const root of roots) {
      for (const file of walk(root)) {
        readFileSync(file, "utf8")
          .split("\n")
          .forEach((line, index) => {
            const code = line.split("//")[0];
            if (code.includes('"ar-SA"') || code.includes("'ar-SA'")) {
              offenders.push(`${file}:${index + 1}: ${line.trim().slice(0, 90)}`);
            }
          });
      }
    }
    expect(offenders, "these lines format with Arabic-Indic digits").toEqual([]);
  });
});
