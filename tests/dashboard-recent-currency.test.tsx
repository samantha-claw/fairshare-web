// @vitest-environment jsdom
// #398: every row in the dashboard's Recent Activity was formatted in the widget's single display
// currency instead of the currency the expense was recorded in, so creating one group in a second
// currency relabelled every other group's expenses. A $7.50 expense read "SDG 7.50".
//
// The currency is nested under `expense_group` (the RPC puts it there), so `exp.currency` is always
// undefined and the fallback used to win every time. These assert the rendered string per row, because
// a formatter call cannot tell which row got which currency.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/en/dashboard",
}));

import { RecentActivityList } from "@/app/[locale]/dashboard/_components/overview-widget";
import type { RecentExpense } from "@/types/dashboard";

const messages = JSON.parse(readFileSync(resolve(process.cwd(), "messages/en.json"), "utf8"));

function expense(overrides: Partial<RecentExpense> & { id: string; name: string }): RecentExpense {
  return {
    amount: 0,
    created_at: new Date().toISOString(),
    group_id: "g1",
    paid_by_profile: null,
    expense_group: null,
    ...overrides,
  } as RecentExpense;
}

function renderFeed(expenses: RecentExpense[], currency: string) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <RecentActivityList expenses={expenses} currency={currency} />
    </NextIntlClientProvider>
  );
}

afterEach(cleanup);

describe("#398 a recent-expense row keeps its own currency", () => {
  it("formats each row in its group's currency, not the widget's", () => {
    // The widget's own currency is SDG, which is what the page resolves when an account holds more
    // than one bucket. Both rows below belong to groups in other currencies.
    renderFeed(
      [
        expense({ id: "1", name: "Taxi", amount: 7.5, expense_group: { name: "USD group", currency: "USD" } }),
        expense({ id: "2", name: "Dinner", amount: 10, expense_group: { name: "SDG group", currency: "SDG" } }),
      ],
      "SDG"
    );

    expect(screen.getByText("$7.50")).toBeTruthy();
    expect(screen.getByText("SDG 10.00")).toBeTruthy();
    // The USD row must not have been relabelled.
    expect(screen.queryByText("SDG 7.50")).toBeNull();
  });

  it("prefers a currency on the row itself over the group's", () => {
    renderFeed(
      [expense({ id: "3", name: "Fuel", amount: 5, currency: "EUR", expense_group: { name: "USD group", currency: "USD" } })],
      "SDG"
    );

    expect(screen.getByText(/5\.00/).textContent).toContain("€");
  });

  it("falls back to the widget currency only when the row genuinely has none", () => {
    renderFeed([expense({ id: "4", name: "Tea", amount: 2, expense_group: { name: "No currency group" } })], "USD");

    expect(screen.getByText("$2.00")).toBeTruthy();
  });
});
