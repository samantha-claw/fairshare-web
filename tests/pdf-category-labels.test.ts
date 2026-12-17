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

// The formatter test above catches a missing dictionary entry. It cannot catch the cell passing the
// stored value straight through, because it never looks at the document. This one does: it builds
// the report for both locales and walks the element tree the document assembles, so the assertion is
// on the text the category cell actually renders.
import { GroupReportDocument } from "@/lib/pdf/group-report";
import type { Expense, Group, Member } from "@/types/group";

const ME = "11111111-2222-3333-4444-555555555555";

function collectText(node: unknown, out: string[] = []): string[] {
  if (node === null || node === undefined || typeof node === "boolean") return out;
  if (typeof node === "string" || typeof node === "number") {
    out.push(String(node));
    return out;
  }
  if (Array.isArray(node)) {
    for (const child of node) collectText(child, out);
    return out;
  }
  const element = node as { props?: { children?: unknown } };
  if (element.props) collectText(element.props.children, out);
  return out;
}

function reportText(locale: string): string {
  const categories = ["food", "transport", "other"];
  const group = {
    id: "g-1",
    name: "Trip",
    currency: "EUR",
    created_at: "2026-12-01T00:00:00Z",
    owner_id: ME,
  } as unknown as Group;
  const members = [
    { id: ME, display_name: "Kli", username: "kli", full_name: "Kli Mixico" },
  ] as unknown as Member[];
  const expenses = categories.map((category, i) => ({
    id: `e-${i}`,
    name: `Expense ${i}`,
    category,
    amount: 10,
    paid_by: ME,
    created_at: "2026-12-02T00:00:00Z",
    expense_splits: [{ user_id: ME, amount: 10 }],
  })) as unknown as Expense[];

  const tree = GroupReportDocument({
    group,
    members,
    expenses,
    currencyBalances: null,
    plan: null,
    formerMembers: [],
    pendingSettlements: [],
    completedSettlements: [],
    totalGroupExpensesMinor: 30,
    currentUserId: ME,
    locale,
  });

  return collectText(tree).join(" | ");
}

describe("#219 the category cell renders the name, not the stored value", () => {
  it("renders the Arabic name in the Arabic document and never the raw key", () => {
    const text = reportText("ar");
    for (const { value } of EXPENSE_CATEGORIES) {
      // Only the three categories used in the fixture appear in the document.
      if (!["food", "transport", "other"].includes(value)) continue;
      expect(text, `ar document is missing ${value}`).toContain(ar.categories[value]);
      expect(text, `ar document printed the key for ${value}`).not.toContain(`cat_${value}`);
    }
  });

  it("renders the English name in the English document", () => {
    const text = reportText("en");
    for (const { value } of EXPENSE_CATEGORIES) {
      if (!["food", "transport", "other"].includes(value)) continue;
      expect(text, `en document is missing ${value}`).toContain(en.categories[value]);
    }
  });
});
