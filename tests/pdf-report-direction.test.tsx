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

import { Page } from "@react-pdf/renderer";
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

// The children of `Document` are an array and the Page is first, the same shape the other PDF tests
// walk. The type is asserted rather than assumed: the cover gained an Svg, and if anything is ever
// put ahead of the Page this fails here instead of quietly checking the wrong element's style.
function pageStyle(locale: string): Record<string, unknown>[] {
  const report = render(locale) as ReactElement<{ children: unknown }>;
  const children = report.props.children;
  const page = (Array.isArray(children) ? children : [children])[0] as ReactElement<{ style: unknown }>;
  expect(page.type).toBe(Page);
  const style = page.props.style;
  return Array.isArray(style) ? (style as Record<string, unknown>[]) : [style as Record<string, unknown>];
}

const hasArabicFont = (style: Record<string, unknown>[]) =>
  style.some((entry) => entry?.fontFamily === "IBM Plex Sans Arabic");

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
});
