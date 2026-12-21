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

// #406: the group's currency is not the expense's. `expenses.currency` is stamped at insert and frozen;
// a group's currency can still move. These rows are what the feed sees after that move, now that the RPC
// sends the recorded currency on the row itself.
describe("#406 a drifted row is labelled with the currency it was recorded in", () => {
  it("uses the recorded currency, not the group's current one", () => {
    renderFeed(
      [
        expense({
          id: "5",
          name: "Dinner",
          amount: 7.5,
          currency: "USD",
          expense_group: { name: "Cairo trip", currency: "EGP" },
        }),
      ],
      "EGP"
    );

    expect(screen.getByText("$7.50")).toBeTruthy();
    expect(screen.queryByText("EGP 7.50")).toBeNull();
  });

  it("keeps the recorded currency's exponent, so a yen row is not read as piastres", () => {
    // Recorded in JPY (0 decimals) in a group that has since become EGP (2 decimals). Labelling it with
    // the group's currency would not only rename the money, it would scale the number by 100.
    renderFeed(
      [
        expense({
          id: "6",
          name: "Sushi",
          amount: 1000,
          currency: "JPY",
          expense_group: { name: "Cairo trip", currency: "EGP" },
        }),
      ],
      "EGP"
    );

    expect(screen.getByText("¥1,000")).toBeTruthy();
    expect(screen.queryByText("EGP 1,000.00")).toBeNull();
  });

  it("still falls back to the group for a payload that predates the field", () => {
    // The fallback is honest only about what it is: a guess. It is kept for an older payload, and this
    // asserts the guess is at least the group's currency rather than the widget's.
    renderFeed(
      [expense({ id: "7", name: "Tea", amount: 2, expense_group: { name: "Cairo trip", currency: "EGP" } })],
      "SDG"
    );

    expect(screen.getByText("EGP 2.00")).toBeTruthy();
  });
});
