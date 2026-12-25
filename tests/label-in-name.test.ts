// #605: WCAG 2.5.3 (Label in Name) - the words a person sees on a control have to be part of what
// assistive technology calls it, or voice control cannot reach the control by the words on screen.
//
// The three group-header buttons hide their visible label below the sm breakpoint (#601), so their
// accessible name comes from a different catalogue key than their visible text. Nothing else checks
// that the two agree, and #605 is what happens when they do not: the Arabic visible label carried the
// definite article and the Arabic name did not, so the visible form was not inside the name.
//
// #609: the pairs are derived from the catalogue rather than written out here. A hand-written list
// stops covering the surface the moment someone adds a labelled control, and the list looks complete
// while it is not. The derivation is the convention the catalogues already follow - a control's
// visible label is `<name>` and its accessible name is `<name>Title` - so a new pair is covered by
// existing, and a `*Title` key with no visible sibling is reported instead of quietly passing.
//
// What this still cannot see, and the reason #609 is not closed by it: the guard compares catalogue
// values, so a call site that pairs a *different* key than its own label passes. Proving the rendered
// button would need a test that renders the page inside a real `NextIntlClientProvider` with the
// catalogue, rather than the mocked `next-intl` the component tests use. The derived pairs make that
// assertion easier to write and make this list impossible to forget; they do not replace it.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const catalogue = (locale: string): Record<string, unknown> =>
  JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8")).groupDetail;

const isString = (value: unknown): value is string => typeof value === "string";

/**
 * Every control whose accessible name is a `*Title` key beside its visible label.
 *
 * Derived, not listed: for each string key `k` with a sibling `${k}Title`, the pair is `[k, kTitle]`.
 * Sorted so a failure names the same pair in the same order on every run.
 */
const pairs = (cat: Record<string, unknown>): Array<[string, string]> =>
  Object.keys(cat)
    .filter((key) => isString(cat[key]) && isString(cat[`${key}Title`]))
    .sort()
    .map((key) => [key, `${key}Title`]);

/** `*Title` keys whose visible label is not a sibling, which is the shape #605 started as. */
const orphanTitles = (cat: Record<string, unknown>): string[] =>
  Object.keys(cat)
    .filter((key) => key.endsWith("Title") && isString(cat[key]))
    .filter((key) => !isString(cat[key.slice(0, -"Title".length)]))
    .sort();

describe("#605 every header button's visible label is inside its accessible name", () => {
  for (const locale of ["en", "ar"]) {
    it(`holds in ${locale}, for every pair the catalogue defines`, () => {
      const cat = catalogue(locale);
      const derived = pairs(cat);

      // A rename that broke the convention would empty this list, and an empty list passes every
      // assertion inside the loop. The count is the guard on the guard.
      expect(derived.length, `${locale}: no visible/name pairs found under groupDetail`).toBeGreaterThanOrEqual(2);

      for (const [visibleKey, nameKey] of derived) {
        const visible = cat[visibleKey] as string;
        const name = cat[nameKey] as string;

        expect(
          name,
          `${locale}: the visible label "${visible}" (${visibleKey}) is not inside the accessible name "${name}" (${nameKey})`,
        ).toContain(visible);
      }
    });

    it(`has a visible label for every accessible name in ${locale}`, () => {
      // A `*Title` with no sibling is a control named from one key and labelled from nowhere the
      // convention can see - the shape #605 was, before anyone compared the two strings.
      expect(orphanTitles(catalogue(locale)), `${locale}: names with no visible label beside them`).toEqual([]);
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
