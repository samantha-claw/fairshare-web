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

import { Page, Svg, Text } from "@react-pdf/renderer";
import type { Expense, Member } from "@/types/group";
import { getCategoryInfo } from "@/types/group";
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

// #536: the page style was the only direction decision this file pinned. Three more derive from the
// same `rtl`, and each could go back to `locale === "ar"` and stay green - so each gets a fixture
// that renders it and an assertion on the answer rather than on a literal.
const member: Member = {
  id: "u1",
  username: "sam",
  full_name: "Sam Sample",
  display_name: "Sam",
  avatar_url: "",
  profiles: { username: "sam", full_name: "Sam Sample", display_name: "Sam", avatar_url: "" },
};

const expense: Expense = {
  id: "e1",
  name: "Dinner",
  amount: 1200,
  created_at: date,
  paid_by: "u1",
  category: "food",
  profiles: { full_name: "Sam Sample", username: "sam", display_name: "Sam" },
  expense_splits: [{ user_id: "u1", amount: 600 }],
};

function richReport(locale: string) {
  return GroupReportDocument({
    locale,
    group: { id: "group", name: "Fixture", currency: "USD", owner_id: "u1", created_at: date },
    members: [member],
    formerMembers: [],
    expenses: [expense],
    currencyBalances: [
      {
        user_id: "u1",
        display_name: "Sam",
        avatar_url: "",
        total_paid: 1200,
        total_owed: 600,
        net_balance: 600,
        currency: "USD",
      },
    ],
    plan: [],
    pendingSettlements: [],
    completedSettlements: [],
    totalGroupExpensesMinor: 1200,
    currentUserId: "u1",
  });
}

function styleEntries(node: ReactElement<Record<string, unknown>>): Record<string, unknown>[] {
  const style = node.props.style;
  return Array.isArray(style) ? (style as Record<string, unknown>[]) : [style as Record<string, unknown>];
}

function textOf(children: unknown): string {
  if (typeof children === "string" || typeof children === "number") return String(children);
  if (Array.isArray(children)) return children.map(textOf).join("");
  if (children && typeof children === "object" && "props" in children) {
    return textOf((children as ReactElement<{ children: unknown }>).props.children);
  }
  return "";
}

// The rows the report lays out: the stats row, the table header, every table row, the balance card's
// inner row, and the settlement cards. A fixture with one expense and one balance produces four.
function reversedRows(locale: string) {
  return nodes(richReport(locale)).filter((node) =>
    styleEntries(node).some((entry) => entry?.flexDirection === "row-reverse")
  );
}

function alignItemsValues(locale: string) {
  return nodes(richReport(locale))
    .flatMap(styleEntries)
    .map((entry) => entry?.alignItems)
    .filter(Boolean);
}

function categoryBadgeHasEmoji(locale: string) {
  const emoji = getCategoryInfo("food").emoji;
  expect(emoji.length).toBeGreaterThan(0);
  return nodes(richReport(locale)).some(
    (node) => node.type === Text && textOf(node.props.children).includes(emoji)
  );
}

describe("#536 every direction decision in the report comes from the same answer", () => {
  it("reverses the rows it lays out when directionFor answers rtl, and not otherwise", () => {
    // "en" is rtl under the mock, so every laid-out row reverses; "ar" is ltr and none does.
    expect(reversedRows("en").length).toBeGreaterThanOrEqual(4);
    expect(reversedRows("ar")).toEqual([]);
  });

  it("aligns the balance card's text column to the start edge", () => {
    expect(alignItemsValues("en")).toContain("flex-end");
    expect(alignItemsValues("ar")).toContain("flex-start");
  });

  it("drops the category emoji under both answers", () => {
    // #536 asked this cell the same direction question as the rest of the report, and it answered by
    // dropping the emoji for rtl only. #540 then showed the emoji is unprintable in either direction:
    // the page font is Helvetica, which has no glyph for it, so the LTR document printed the surrogate
    // halves as stray Latin characters over every chip label. The chip now carries its label alone, so
    // the answer to the direction question no longer decides anything here - and the mock still runs,
    // which is what makes this assert the absence under both answers rather than under one locale.
    expect(categoryBadgeHasEmoji("en")).toBe(false);
    expect(categoryBadgeHasEmoji("ar")).toBe(false);
  });
});
