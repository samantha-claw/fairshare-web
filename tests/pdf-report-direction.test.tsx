import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

// #516: the report used to decide its own direction with `locale === "ar"` instead of asking
// `directionFor`, the one place a locale becomes a direction. A plain render test cannot tell the
// two implementations apart - with the real function they produce the same document - so this file
// inverts the answer. A document that still decides for itself renders the opposite of what these
// assertions expect and fails, which is the only way to know the test would catch a revert.
vi.mock("@/lib/direction", () => ({
  directionFor: vi.fn((locale: string) => (locale === "ar" ? "ltr" : "rtl")),
}));

import { Page, Svg } from "@react-pdf/renderer";
import { directionFor } from "@/lib/direction";
import { GroupReportDocument } from "@/lib/pdf/group-report";

const date = "2026-12-12T12:00:00Z";

function render(locale: string) {
  return GroupReportDocument({
    locale,
    group: { id: "group", name: "Fixture", currency: "USD", owner_id: "a", created_at: date },
    members: [],
    formerMembers: [],
    expenses: [],
    currencyBalances: [],
    plan: [],
    pendingSettlements: [],
    completedSettlements: [],
    totalGroupExpensesMinor: 0,
  });
}

function nodes(element: unknown): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(element)) return element.flatMap(nodes);
  if (element === null || typeof element !== "object" || !("props" in element)) return [];
  const node = element as ReactElement<Record<string, unknown>>;
  return [node, ...nodes(node.props.children)];
}

// The children of `Document` are an array and the Page is first, the same shape the other PDF tests
// walk. The type is asserted rather than assumed: the cover gained an Svg, and if anything is ever
// put ahead of the Page this fails here instead of quietly checking the wrong element's style.
function page(locale: string): ReactElement<Record<string, unknown>> {
  const report = render(locale) as ReactElement<{ children: unknown }>;
  const children = report.props.children;
  const first = (Array.isArray(children) ? children : [children])[0] as ReactElement<Record<string, unknown>>;
  expect(first.type).toBe(Page);
  return first;
}

function pageStyle(locale: string): Record<string, unknown>[] {
  const style = page(locale).props.style;
  return Array.isArray(style) ? (style as Record<string, unknown>[]) : [style as Record<string, unknown>];
}

const hasArabicFont = (style: Record<string, unknown>[]) =>
  style.some((entry) => entry?.fontFamily === "IBM Plex Sans Arabic");

// The cover mark sits at the start edge, so it has to move with the direction. Reading it off the
// Svg's own style is what pins it: the rendered check is UI's, but a document that stopped aligning
// the mark fails here.
function coverGlyphAlign(locale: string): unknown {
  const svg = nodes(page(locale)).find((node) => node.type === Svg);
  expect(svg, "the cover no longer draws the mark").toBeDefined();
  const style = svg?.props.style;
  const entries = Array.isArray(style) ? (style as Record<string, unknown>[]) : [style as Record<string, unknown>];
  return entries.map((entry) => entry?.alignSelf).find(Boolean);
}

describe("#516 the report takes its direction from directionFor", () => {
  it("lays out a locale directionFor calls rtl as rtl", () => {
    // The mock answers "rtl" for "en", so a document that asks is laid out rtl while the locale is
    // not Arabic - something only a delegating implementation can produce.
    const style = pageStyle("en");
    expect(style).toContainEqual({
      fontFamily: "IBM Plex Sans Arabic",
      direction: "rtl",
      textAlign: "right",
    });
    expect(vi.mocked(directionFor)).toHaveBeenCalledWith("en");
  });

  it("lays out a locale directionFor calls ltr as ltr, even when the locale is Arabic", () => {
    const style = pageStyle("ar");
    expect(style.some((entry) => entry?.direction === "rtl")).toBe(false);
    expect(style.some((entry) => entry?.textAlign === "right")).toBe(false);
    expect(hasArabicFont(style)).toBe(false);
    expect(vi.mocked(directionFor)).toHaveBeenCalledWith("ar");
  });

  it("puts the cover mark at the start edge, so it follows the direction", () => {
    // "en" is rtl under the mock, so the mark aligns to the end edge; "ar" is ltr and it aligns to
    // the start. A mark fixed at the physical left would read "flex-start" in both.
    expect(coverGlyphAlign("en")).toBe("flex-end");
    expect(coverGlyphAlign("ar")).toBe("flex-start");
  });
});
