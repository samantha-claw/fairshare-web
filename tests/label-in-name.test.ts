// #605: WCAG 2.5.3 (Label in Name) - the words a person sees on a control have to be part of what
// assistive technology calls it, or voice control cannot reach the control by the words on screen.
//
// The three group-header buttons hide their visible label below the sm breakpoint (#601), so their
// accessible name comes from a different catalogue key than their visible text. Nothing else checks
// that the two agree, and #605 is what happens when they do not: the Arabic visible label carried the
// definite article and the Arabic name did not, so the visible form was not inside the name.
//
// This reads the catalogues rather than the rendered page. The component tests mock next-intl, so a
// rendered assertion would compare a key to itself; what this cannot see is a call site that pairs a
// different key than the pair listed here, which stays a review question.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const catalogue = (locale: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8")).groupDetail;

// [visible label key, accessible name key], both under groupDetail.
//
// The export button is deliberately absent: its visible text and its accessible name are the same
// key, so a pair for it would assert that a string contains itself and could never fail. Its real
// assertion is the in-flight case below, where the visible text changes to `generating` while the
// name stays `download`.
const PAIRS: Array<[string, string]> = [
  ["share", "shareTitle"],
  ["settings", "settingsTitle"],
];

const pick = (node: Record<string, unknown>, path: string): unknown =>
  path.split(".").reduce<unknown>((acc, key) => (acc as Record<string, unknown> | undefined)?.[key], node);

describe("#605 every header button's visible label is inside its accessible name", () => {
  for (const locale of ["en", "ar"]) {
    it(`holds in ${locale}`, () => {
      const cat = catalogue(locale);

      for (const [visibleKey, nameKey] of PAIRS) {
        const visible = pick(cat, visibleKey);
        const name = pick(cat, nameKey);

        expect(typeof visible, `${visibleKey} is missing from ${locale}`).toBe("string");
        expect(typeof name, `${nameKey} is missing from ${locale}`).toBe("string");
        expect(
          name,
          `${locale}: the visible label "${visible}" is not inside the accessible name "${name}"`,
        ).toContain(visible);
      }
    });
  }

  // While a PDF export is running the button's visible text becomes `generating` and its name stays
  // `download`. The action is still an export, and the Arabic in-flight label contains the word the
  // name uses, so this case pins that rather than leaving it to a later review.
  it("keeps the export's in-flight label inside its name in Arabic", () => {
    const cat = catalogue("ar") as { export: Record<string, string> };

    expect(cat.export.generating).toContain(cat.export.download);
  });
});
