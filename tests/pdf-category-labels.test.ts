// #219 review — the first version of this change put the category names in the PDF's English
// dictionary only. The Arabic PDF then printed the raw keys (`cat_food`) in the category column,
// while the catalog test stayed green because it only read the two JSON catalogs and never touched
// the document. These assert the string the document actually renders, per locale.
//
// Reading text back out of a rendered PDF needs a parser the repo does not have, so the assertion
// is made against `pdfCategoryLabel`, the one function the document calls for that cell, and its
// output is compared with the catalog entry for the same locale. A missing dictionary entry makes
// the lookup fall through to the key, which is exactly the shipped defect, so this fails on it.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pdfCategoryLabel } from "@/lib/pdf/group-report";
import { EXPENSE_CATEGORIES } from "@/types/group";

const read = (locale: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8"));

const en = read("en");
const ar = read("ar");

describe("#219 the PDF prints the category name, in the document's locale", () => {
  it("prints the English name for every category in an English document", () => {
    for (const { value } of EXPENSE_CATEGORIES) {
      expect(pdfCategoryLabel("en", value), `en ${value}`).toBe(en.categories[value]);
    }
  });

  it("prints the Arabic name for every category in an Arabic document", () => {
    for (const { value } of EXPENSE_CATEGORIES) {
      const label = pdfCategoryLabel("ar", value);
      // The defect was the key itself appearing in the column.
      expect(label, `ar ${value} printed its own key`).not.toBe(`cat_${value}`);
      expect(label, `ar ${value}`).toBe(ar.categories[value]);
    }
  });

  it("never prints a Latin-only string in an Arabic document", () => {
    for (const { value } of EXPENSE_CATEGORIES) {
      expect(/[\u0600-\u06FF]/.test(pdfCategoryLabel("ar", value)), `ar ${value} is not Arabic`).toBe(
        true
      );
    }
  });
});
