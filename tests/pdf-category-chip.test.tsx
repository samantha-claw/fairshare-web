// @vitest-environment node
// #540: every category chip in the English report printed an unencodable emoji. The page font is
// Helvetica, which has no glyph for U+1F37D and friends, so the renderer printed the surrogate halves
// as stray Latin characters over the start of the label - "<}Food & Drinks", "=—Transport" and so on,
// a different mark on every row. This asserts what the document renders into the chip: the category's
// label and nothing else, in both locales.
//
// It reads the document's element tree rather than the rendered PDF because the stray characters are
// already Latin: a PDF text read would find "Food & Drinks" preceded by "<}", and the point is that
// the chip has no prefix at all.
import { describe, expect, it } from "vitest";
import type { ReactElement } from "react";
import { GroupReportDocument, pdfCategoryLabel } from "@/lib/pdf/group-report";
import { EXPENSE_CATEGORIES } from "@/types/group";
import { reportProps } from "./pdf-document-streams";

function strings(element: unknown): string[] {
  if (Array.isArray(element)) return element.flatMap(strings);
  if (element === null || typeof element !== "object" || !("props" in element)) return [];
  const node = element as ReactElement<Record<string, unknown>>;
  const own = typeof node.props.children === "string" ? [node.props.children as string] : [];
  return [...own, ...strings(node.props.children)];
}

describe("#540 the category chip carries its label and nothing else", () => {
  // The fixture renders one expense in each of these two categories, so each label appears once.
  const rendered = ["food", "transport"] as const;

  it.each(["en", "ar"])("prints no emoji before the label (%s)", (locale) => {
    const text = strings(GroupReportDocument(reportProps(locale)));
    for (const category of rendered) {
      const label = pdfCategoryLabel(locale, category);
      expect(text, `${locale} chip for ${category}`).toContain(label);
    }
  });

  it("would have caught the emoji, because every category carries one", () => {
    // If a category ever loses its emoji this check stops being about anything, so it is asserted
    // rather than assumed: the defect was one per category, not one per row.
    for (const { emoji } of EXPENSE_CATEGORIES) {
      expect(emoji.length).toBeGreaterThan(0);
      // WinAnsi ends at U+00FF; anything above it is what Helvetica cannot encode.
      expect([...emoji].some((char) => char.codePointAt(0)! > 0xff)).toBe(true);
    }
  });
});
