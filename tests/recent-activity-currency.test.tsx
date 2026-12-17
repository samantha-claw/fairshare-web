// @vitest-environment jsdom
// #112: the recent-activity feed formats each stored amount in its own group's currency. Before this it
// called formatCurrency with no code, so a JPY row read as dollars - the amount was right and the
// currency was invented.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("@/i18n/navigation", () => ({
  Link: (props: { children?: unknown; href?: string }) => (
    <a href={props.href}>{props.children as never}</a>
  ),
}));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));

import { RecentActivityFeed } from "@/app/[locale]/dashboard/_components/recent-activity-feed";
import type { RecentExpense } from "@/types/dashboard";

function row(overrides: Partial<RecentExpense>): RecentExpense {
  return {
    id: "e1",
    name: "Dinner",
    amount: 1000,
    created_at: new Date().toISOString(),
    group_id: "g1",
    paid_by_profile: { display_name: "Sam", avatar_url: "" },
    expense_group: { name: "Tokyo", currency: "JPY" },
    ...overrides,
  };
}

afterEach(cleanup);

describe("#112 the feed formats each row in its group's currency", () => {
  it("shows a JPY amount as yen, not as dollars", () => {
    render(<RecentActivityFeed expenses={[row({ amount: 1000 })]} />);

    expect(screen.getByText("¥1,000")).toBeTruthy();
    expect(screen.queryByText("$1,000.00")).toBeNull();
  });

  it("keeps each row in its own currency when they differ", () => {
    render(
      <RecentActivityFeed
        expenses={[
          row({ id: "e1", amount: 1000, expense_group: { name: "Tokyo", currency: "JPY" } }),
          row({ id: "e2", amount: 12.34, expense_group: { name: "Berlin", currency: "EUR" } }),
          row({ id: "e3", amount: 5, expense_group: { name: "Boston", currency: "USD" } }),
        ]}
      />
    );

    expect(screen.getByText("¥1,000")).toBeTruthy();
    expect(screen.getByText("€12.34")).toBeTruthy();
    expect(screen.getByText("$5.00")).toBeTruthy();
  });

  it("shows a dash rather than a rounded number for an amount the currency cannot hold", () => {
    render(<RecentActivityFeed expenses={[row({ amount: 1000.5 })]} />);

    expect(screen.getByText("—")).toBeTruthy();
  });

  it("falls back to the formatter's default only when the payload has no currency", () => {
    render(<RecentActivityFeed expenses={[row({ amount: 5, expense_group: { name: "Legacy" } })]} />);

    expect(screen.getByText("$5.00")).toBeTruthy();
  });
});
