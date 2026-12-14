// #219 — the ten expense categories were English labels in `types/group.ts`, rendered straight into
// the Arabic UI, the CSV export and the PDF. The labels now live in the `categories` namespace of
// each catalog, keyed by the stored value. These pin the two ways that can rot: a stored value with
// no catalog key (a blank option in the UI) and an Arabic catalog that just copies the English.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { EXPENSE_CATEGORIES } from "@/types/group";

const read = (locale: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8"));

const en = read("en");
const ar = read("ar");

describe("#219 category labels", () => {
  it("has a catalog key for every stored category value, in both locales", () => {
    for (const { value } of EXPENSE_CATEGORIES) {
      expect(en.categories?.[value], `en.categories.${value}`).toBeTruthy();
      expect(ar.categories?.[value], `ar.categories.${value}`).toBeTruthy();
    }
  });

  it("has no catalog key for a value that is not a stored category", () => {
    const values = new Set(EXPENSE_CATEGORIES.map((c) => c.value));
    for (const key of Object.keys(en.categories ?? {})) {
      expect(values.has(key as never), `en.categories.${key} has no stored value`).toBe(true);
    }
  });

  it("actually translates, rather than copying English into the Arabic catalog", () => {
    for (const { value } of EXPENSE_CATEGORIES) {
      expect(ar.categories[value], `ar.categories.${value} is still English`).not.toBe(
        en.categories[value]
      );
    }
  });

  it("keeps the English wording the UI already showed", () => {
    // The English labels are unchanged on purpose: this change is about where they live, not what
    // they say, so a reviewer can diff the Arabic and see the only intended difference.
    expect(en.categories.food).toBe("Food & Drinks");
    expect(en.categories.other).toBe("Other");
  });
});
