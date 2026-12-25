// @vitest-environment jsdom
// #662: activity as its own destination. These hold the parts a unit test can hold - the day keys and
// their zone, the filter sets, the row's shape for each category, and the two rules the vote was
// explicit about (no counts on the strip, no count badge on the day headers). The pixels are the
// browser captures; jsdom has no layout and no bidi engine.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useLocale: () => "ar",
  useTranslations: (namespace?: string) => (key: string, values?: Record<string, unknown>) =>
    values ? `${namespace}.${key}:${JSON.stringify(values)}` : `${namespace}.${key}`,
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={typeof href === "string" ? href : "#"}>{children}</a>
  ),
}));

const feedState = {
  rows: [] as unknown[],
  loading: false,
  loadingMore: false,
  failed: false,
  exhausted: true,
  loadMore: () => {},
  reload: () => {},
};
vi.mock("@/hooks/use-activity-feed", () => ({
  useActivityFeed: () => feedState,
  ACTIVITY_PAGE_SIZE: 20,
}));

import ActivityPage from "@/app/[locale]/dashboard/activity/page";
import {
  dayLabel,
  localDayKey,
  matchesFilter,
  relativeTime,
  rowAmount,
  withDayKeys,
  type ActivityFeedRow,
} from "@/lib/activity/feed";

afterEach(cleanup);

const row = (over: Partial<ActivityFeedRow>): ActivityFeedRow => ({
  id: "a1",
  action: "expense_added",
  created_at: "2026-12-25T09:00:00Z",
  group_id: "g1",
  group_name: "Flat 3",
  metadata: { expense_name: "Dinner", amount: 1234, currency: "USD" },
  settlement_id: null,
  ...over,
});

describe("#662 the day keys are the reader's day, not UTC", () => {
  it("files a 01:00 Cairo row under its own day, where UTC would file it under the day before", () => {
    // 2026-12-25T23:30Z is 2026-12-26 01:30 in Cairo.
    const instant = "2026-12-25T23:30:00Z";
    expect(localDayKey(instant, "UTC")).toBe("2026-12-25");
    expect(localDayKey(instant, "Africa/Cairo")).toBe("2026-12-26");
  });

  it("names today and yesterday in that same zone", () => {
    const now = new Date("2026-12-26T09:00:00Z");
    const labels = { today: "TODAY", yesterday: "YESTERDAY" };
    expect(dayLabel("2026-12-26", now, "Africa/Cairo", labels)).toBe("TODAY");
    expect(dayLabel("2026-12-25", now, "Africa/Cairo", labels)).toBe("YESTERDAY");
    expect(dayLabel("2026-12-01", now, "Africa/Cairo", labels)).toBeNull();
  });

  it("keys every row by the timestamp it displays", () => {
    const keyed = withDayKeys([row({ created_at: "2026-12-25T23:30:00Z" })], "Africa/Cairo");
    expect(keyed[0].dayKey).toBe("2026-12-26");
  });
});

describe("#662 the filter sets cover every action in the enum", () => {
  it("puts the two expense actions in expenses and the five settlement actions in settlements", () => {
    expect(matchesFilter(row({ action: "expense_added" }), "expenses")).toBe(true);
    expect(matchesFilter(row({ action: "expense_deleted" }), "expenses")).toBe(true);
    expect(matchesFilter(row({ action: "settlement_approved" }), "expenses")).toBe(false);
    expect(matchesFilter(row({ action: "settlement_approved" }), "settlements")).toBe(true);
  });

  it("gives the membership and group events their own bucket, per LEAD's ruling", () => {
    for (const action of [
      "member_added",
      "member_removed",
      "group_created",
      "group_updated",
      "ownership_transferred",
    ]) {
      expect(matchesFilter(row({ action }), "group"), action).toBe(true);
      expect(matchesFilter(row({ action }), "expenses"), action).toBe(false);
    }
  });

  it("puts every action in All", () => {
    for (const action of [
      "expense_added",
      "expense_deleted",
      "settlement_recorded",
      "settlement_initiated",
      "settlement_approved",
      "settlement_rejected",
      "settlement_deleted",
      "member_added",
      "member_removed",
      "group_created",
      "group_updated",
      "ownership_transferred",
    ]) {
      expect(matchesFilter(row({ action }), "all"), action).toBe(true);
    }
  });
});

describe("#662 a row's amount comes from its own metadata or not at all", () => {
  it("formats an expense amount from the row", () => {
    expect(rowAmount(row({}), "en-US")).toBe("$1,234.00");
  });

  it("returns null for a settlement row without a currency, rather than borrowing the group's", () => {
    // The #665 window: settlement writers do not store `currency` yet. A join to `groups.currency`
    // would relabel history the moment a group changes currency, so the page shows no figure.
    const settlement = row({
      action: "settlement_approved",
      settlement_id: "s1",
      metadata: { amount: 5000, to_user: "u2" },
    });
    expect(rowAmount(settlement, "en-US")).toBeNull();
  });
});

describe("#662 relative time is Western digits in Arabic", () => {
  const t = (key: string, values?: Record<string, number>) =>
    values ? `${key}:${JSON.stringify(values)}` : key;

  it("counts minutes, hours and days against one now", () => {
    const now = new Date("2026-12-25T12:00:00Z");
    expect(relativeTime("2026-12-25T11:59:30Z", now, t)).toBe("justNow");
    expect(relativeTime("2026-12-25T11:30:00Z", now, t)).toBe('minutesAgo:{"minutes":30}');
    expect(relativeTime("2026-12-25T09:00:00Z", now, t)).toBe('hoursAgo:{"hours":3}');
    expect(relativeTime("2026-12-22T12:00:00Z", now, t)).toBe('daysAgo:{"days":3}');
  });

  it("never emits an Arabic-Indic digit", () => {
    const now = new Date("2026-12-25T12:00:00Z");
    const text = relativeTime("2026-12-22T12:00:00Z", now, t);
    expect(text).not.toMatch(/[\u0660-\u0669]/);
  });
});

describe("#662 the page", () => {
  beforeEach(() => {
    feedState.rows = [];
    feedState.loading = false;
    feedState.failed = false;
    feedState.exhausted = true;
  });

  it("shows the empty state when there is nothing to render", () => {
    render(<ActivityPage />);
    expect(screen.getByText("activity.emptyTitle")).toBeTruthy();
    expect(screen.getByText("activity.emptyBody")).toBeTruthy();
  });

  it("renders a row with its group, its amount and the expense's own name", () => {
    feedState.rows = [row({})];
    const { container } = render(<ActivityPage />);
    const text = container.textContent ?? "";
    expect(text).toContain("Dinner");
    expect(text).toContain("Flat 3");
    // The page formats in the active locale, which in this suite is Arabic: Western digits with the
    // currency's own placement, never Arabic-Indic (LEAD's #181 Option A ruling).
    expect(text).toContain("1,234.00");
    expect(text).not.toMatch(/[\u0660-\u0669]/);
  });

  it("isolates every user-entered string", () => {
    feedState.rows = [row({ group_name: "[AUDIT] Flat", metadata: { expense_name: "[AUDIT] Dinner", amount: 1, currency: "USD" } })];
    const { container } = render(<ActivityPage />);
    const bdis = Array.from(container.querySelectorAll("bdi")).map((b) => b.textContent);
    expect(bdis).toContain("[AUDIT] Dinner");
    expect(bdis).toContain("[AUDIT] Flat");
  });

  it("never ellipsizes a row's title: the type tag wraps under it instead", () => {
    // A structural guard, not a layout one. jsdom has no layout engine, so this holds the shape the
    // 390-wide English capture showed breaking - a `truncate` on the title span - and nothing about how
    // the wrap actually measures in a browser. The pixels are the browser captures.
    feedState.rows = [
      row({
        action: "settlement_approved",
        settlement_id: "s1",
        metadata: { amount: 5000, currency: "USD" },
      }),
    ];
    const { container } = render(<ActivityPage />);

    const title = screen.getByText("activity.action.settlementApproved");
    const titleSpan = title.closest("span");
    expect(titleSpan).toBeTruthy();
    expect(titleSpan?.className).not.toContain("truncate");
    expect(titleSpan?.className).toContain("min-w-0");
    // `break-words` is what keeps a title with no break opportunity inside the row: without it a long
    // token paints past the row and off the page rather than wrapping. The class is the whole guard -
    // drop it and nothing else here fails.
    expect(titleSpan?.className).toContain("break-words");

    // The tag stays in the row, on the wrapping line, rather than being dropped at narrow widths.
    const tag = screen.getByText("activity.tag.settlement");
    const titleLine = titleSpan?.parentElement;
    expect(titleLine?.className).toContain("flex-wrap");
    expect(titleLine?.contains(tag)).toBe(true);
    expect(container.textContent).toContain("activity.tag.settlement");
  });

  it("shows a collapsed settlement's step beside its time", () => {
    feedState.rows = [
      row({
        action: "settlement_approved",
        settlement_id: "s1",
        metadata: { amount: 5000, to_user: "u2" },
        created_at: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
      }),
    ];
    const { container } = render(<ActivityPage />);
    const text = container.textContent ?? "";
    expect(text).toContain("activity.step.approved");
    expect(text).toContain("hoursAgo");
  });

  it("puts no count or badge on the filter strip, and no count badge on a day header", () => {
    feedState.rows = [row({}), row({ id: "a2", created_at: "2026-12-24T09:00:00Z" })];
    const { container } = render(<ActivityPage />);
    for (const tab of Array.from(container.querySelectorAll('[role="tab"]'))) {
      expect(tab.textContent, "a tab carries a label only").toMatch(/^activity\.filter\./);
      expect(tab.querySelector("span")).toBeNull();
    }
    for (const header of Array.from(container.querySelectorAll("h2"))) {
      expect(header.querySelector("span"), "a day header carries no badge").toBeNull();
    }
  });

  it("renders one header per day across two days", () => {
    feedState.rows = [
      row({ id: "a1", created_at: "2026-12-25T09:00:00Z" }),
      row({ id: "a2", created_at: "2026-12-24T09:00:00Z" }),
    ];
    const { container } = render(<ActivityPage />);
    expect(container.querySelectorAll("h2").length).toBe(2);
  });
});
