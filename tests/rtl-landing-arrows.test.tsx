// @vitest-environment node
// #185 — the landing page's arrows pointed right in both locales, so in Arabic they pointed away
// from the reading direction. The auth screens already carried `rtl:rotate-180`; these pin that
// every arrow on the landing page now does too, and that the convention has a precedent in the tree.
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const read = (path: string) => readFileSync(resolve(root, path), "utf8");

const landingFiles = readdirSync(join(root, "components/landing"))
  .filter((f) => f.endsWith(".tsx"))
  .map((f) => `components/landing/${f}`);

const ARROW_JSX = /<(ArrowRight|ChevronRight|ArrowLeft|ChevronLeft)\b[^>]*\/>/g;

describe("#185 landing arrows in Arabic", () => {
  it("gives every arrow on the landing page an RTL flip", () => {
    const offenders: string[] = [];
    let total = 0;

    for (const file of landingFiles) {
      const source = read(file);
      for (const match of source.matchAll(ARROW_JSX)) {
        total += 1;
        if (!match[0].includes("rtl:rotate-180")) {
          offenders.push(`${file}: ${match[0]}`);
        }
      }
    }

    // Five is the count the issue names; a new arrow without a flip fails the offender check.
    expect(total).toBe(5);
    expect(offenders).toEqual([]);
  });

  it("matches the convention the auth screens already use", () => {
    const register = read("app/[locale]/(auth)/register/page.tsx");
    expect(register).toContain("rtl:rotate-180");
  });
});
