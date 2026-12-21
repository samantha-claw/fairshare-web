// @vitest-environment jsdom
// #112: the dashboard's Top Categories donut added `Number(e.amount)` across rows in whatever currency
// each row was in, then labelled the result with the first group's currency. For a user with two
// currencies that is one donut whose slices and percentages add yen to dollars. The donut now draws a
// single currency and lists the others, the way the spending card already does.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/" }));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useRouter: () => ({}),
  usePathname: () => "/",
}));
// The chart's own rendering is recharts; these tests are about the numbers it is handed.
vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  PieChart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Pie: ({ data, dataKey }: { data: unknown[]; dataKey: string }) => (
    <div data-testid="pie" data-rows={JSON.stringify(data)} data-key={dataKey} />
  ),
  Cell: () => null,
  Tooltip: () => null,
}));

import { OverviewWidget } from "@/app/[locale]/dashboard/_components/overview-widget";
import type { RecentExpense } from "@/types/dashboard";

const messages = (locale: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8"));

function expense(overrides: Partial<RecentExpense> = {}): RecentExpense {
  return {
    id: "e1",
    name: "Sushi",
    amount: 1000,
    created_at: "2026-12-10T10:00:00Z",
    group_id: "g1",
    paid_by_profile: { display_name: "Kli", avatar_url: "" },
    expense_group: { name: "Tokyo", currency: "JPY" },
    category: "food",
    ...overrides,
  };
}

function renderWidget(expenses: RecentExpense[], locale: "en" | "ar" = "en") {
  return render(
    <NextIntlClientProvider locale={locale} messages={messages(locale)}>
      <OverviewWidget
        balanceTotals={{ owedToMe: [], iOwe: [], net: [], skipped: 0 }}
        groups={[
          {
            group_id: "g1",
            group_name: "Tokyo",
            currency: "USD",
            net_balance: 5,
            owner_id: "u1",
            created_at: "2026-12-01T00:00:00Z",
          },
        ]}
        recentExpenses={expenses}
      />
    </NextIntlClientProvider>
  );
}

/** The rows the donut was handed, as {name, minor}. */
function pieRows(container: HTMLElement): { name: string; minor: number }[] {
  const pie = container.querySelector('[data-testid="pie"]');
  if (!pie) throw new Error("no pie rendered");
  const rows = JSON.parse(pie.getAttribute("data-rows") ?? "[]") as { name: string; minor: number }[];
  return rows.map(({ name, minor }) => ({ name, minor }));
}

afterEach(cleanup);

describe("#112 the category donut draws one currency", () => {
  it("keeps two currencies out of one set of slices", () => {
    const { container } = renderWidget([
      expense({ id: "e1", amount: 1000, expense_group: { name: "Tokyo", currency: "JPY" } }),
      expense({ id: "e2", amount: 500, expense_group: { name: "Tokyo", currency: "JPY" } }),
      expense({ id: "e3", amount: 10, expense_group: { name: "Trip", currency: "USD" } }),
    ]);

    // The yen rows outnumber the dollar row, so the donut is the yen one, and its slices are yen only.
    expect(pieRows(container)).toEqual([{ name: "food", minor: 1500 }]);
    expect(container.textContent).toContain("In JPY");
  });

  it("lists the currency the donut is not made of, with its own total", () => {
    const { container } = renderWidget([
      expense({ id: "e1", amount: 1000, expense_group: { name: "Tokyo", currency: "JPY" } }),
      expense({ id: "e2", amount: 1000, expense_group: { name: "Tokyo", currency: "JPY" } }),
      expense({ id: "e3", amount: 12.34, expense_group: { name: "Trip", currency: "USD" } }),
    ]);

    const text = (container.textContent ?? "").replace(/\u00a0/g, " ");
    expect(text).toContain(messages("en").overviewWidget.otherCurrenciesExcluded);
    expect(text).toContain("USD");
    expect(text).toContain("12.34");
  });

  it("sums in the currency's own minor unit, so a yen row is one yen and not one hundred", () => {
    const { container } = renderWidget([
      expense({ id: "e1", amount: 1234, expense_group: { name: "Tokyo", currency: "JPY" } }),
      expense({ id: "e2", amount: 1, expense_group: { name: "Tokyo", currency: "JPY" } }),
    ]);

    expect(pieRows(container)).toEqual([{ name: "food", minor: 1235 }]);
  });

  it("says when a row could not be read instead of rounding it into a slice", () => {
    const { container } = renderWidget([
      expense({ id: "e1", amount: 1000, expense_group: { name: "Tokyo", currency: "JPY" } }),
      expense({ id: "e2", amount: 1000.5, expense_group: { name: "Tokyo", currency: "JPY" } }),
    ]);

    expect(pieRows(container)).toEqual([{ name: "food", minor: 1000 }]);
    expect(container.textContent).toContain("could not be read");
  });

  it("says it in Arabic too", () => {
    const { container } = renderWidget(
      [expense({ id: "e1", amount: 1000 }), expense({ id: "e2", amount: 10, expense_group: { name: "Trip", currency: "USD" } })],
      "ar"
    );

    expect(container.textContent).toContain(messages("ar").overviewWidget.otherCurrenciesExcluded);
  });

  it("leaves a single-currency dashboard with just its own donut", () => {
    const { container } = renderWidget([
      expense({ id: "e1", amount: 1000, expense_group: { name: "Tokyo", currency: "JPY" } }),
      expense({ id: "e2", amount: 500, expense_group: { name: "Tokyo", currency: "JPY" } }),
    ]);

    expect(pieRows(container)).toEqual([{ name: "food", minor: 1500 }]);
    expect(container.textContent).not.toContain(messages("en").overviewWidget.otherCurrenciesExcluded);
  });
});

// #406: `code` is used twice - as the label and inside toMinorUnitsOrNull - so a drifted row does not
// only get the wrong prefix, it gets the wrong exponent. The donut must sum it in the currency the
// expense was recorded in, which the RPC now sends on the row.
describe("#406 the donut sums a drifted row in its recorded currency", () => {
  it("does not rescale a recorded JPY amount by the group's EGP exponent", () => {
    const { container } = renderWidget([
      expense({
        id: "e1",
        amount: 1234,
        currency: "JPY",
        expense_group: { name: "Cairo trip", currency: "EGP" },
      }),
    ]);

    // 1234 yen is 1234 minor units. Read as EGP it would be 123400, a hundredfold error in the slice.
    expect(pieRows(container)).toEqual([{ name: "food", minor: 1234 }]);
    expect(container.textContent).toContain("In JPY");
  });

  it("labels the slice with the recorded currency, not the group's", () => {
    const { container } = renderWidget([
      expense({ id: "e1", amount: 10, currency: "USD", expense_group: { name: "Cairo trip", currency: "EGP" } }),
      expense({ id: "e2", amount: 5, currency: "USD", expense_group: { name: "Cairo trip", currency: "EGP" } }),
    ]);

    expect(pieRows(container)).toEqual([{ name: "food", minor: 1500 }]);
    expect(container.textContent).toContain("In USD");
    expect(container.textContent).not.toContain("In EGP");
  });

  it("still reads the group's currency when the payload predates the field", () => {
    const { container } = renderWidget([
      expense({ id: "e1", amount: 1000, expense_group: { name: "Tokyo", currency: "JPY" } }),
    ]);

    expect(pieRows(container)).toEqual([{ name: "food", minor: 1000 }]);
    expect(container.textContent).toContain("In JPY");
  });
});
