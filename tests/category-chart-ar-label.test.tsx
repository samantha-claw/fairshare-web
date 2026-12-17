// @vitest-environment jsdom
// #74 - filed on 11 Dec: on /ar/dashboard the Top Categories legend read "Other" in English while
// the rest of the card was Arabic. The label was English because `getCategoryInfo` returned English
// text, which #219 replaced with catalog keys on 13 Dec.
//
// This is here to answer the issue with a test rather than with a claim. It asserts the Arabic label
// reaches the screen for a stored `other` row, and that the English word does not, so the case cannot
// come back the next time the legend is touched. It also covers the fallback: a stored value that is
// not one of the ten categories renders through `getCategoryInfo` as "other", and that label is
// translated too, because that is the row a user sees when the stored value is junk.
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
vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  PieChart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Pie: () => null,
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
    name: "Bits and pieces",
    amount: 40,
    created_at: "2026-12-10T10:00:00Z",
    group_id: "g1",
    paid_by_profile: { display_name: "Kli", avatar_url: "" },
    expense_group: { name: "Flat", currency: "USD" },
    category: "other",
    ...overrides,
  };
}

function renderWidget(expenses: RecentExpense[], locale: "en" | "ar") {
  return render(
    <NextIntlClientProvider locale={locale} messages={messages(locale)}>
      <OverviewWidget
        balanceTotals={{ owedToMe: [], iOwe: [], net: [], skipped: 0 }}
        groups={[
          {
            group_id: "g1",
            group_name: "Flat",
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

afterEach(cleanup);

describe("#74 the category legend in Arabic", () => {
  it("labels an `other` row in Arabic", () => {
    const { container } = renderWidget([expense()], "ar");

    expect(container.textContent).toContain(messages("ar").categories.other);
    expect(container.textContent).not.toContain("Other");
  });

  it("labels a stored value that is not a known category in Arabic as well", () => {
    // `getCategoryInfo` maps anything unknown to "other", so this is the same row as above reached
    // by the other path - the one a client-chosen category string takes.
    const { container } = renderWidget([expense({ category: "not-a-category" as never })], "ar");

    expect(container.textContent).toContain(messages("ar").categories.other);
    expect(container.textContent).not.toContain("Other");
  });

  it("still shows the English label in English", () => {
    const { container } = renderWidget([expense()], "en");

    expect(container.textContent).toContain(messages("en").categories.other);
  });
});
