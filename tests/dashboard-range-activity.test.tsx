// @vitest-environment jsdom
// #171: the dashboard's range selector filtered on `created_at`, so "Last 7 days" listed groups that
// were *created* in the last 7 days. A group used every day for a year fell off the default view, and a
// group made yesterday with nothing in it appeared.
//
// These read the bar chart's own group list, because that is the list the selector actually narrows -
// the headline cards beside it stay all-time, and an assertion over the whole page would pass whichever
// list was filtered. The settlement case is the one that makes the fix a proof rather than a fixture:
// the group's only activity is a settlement that is older than every expense the reader's capped
// recent-expenses list can hold, so a client-side derivation from that list drops it by construction.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const h = vi.hoisted(() => ({ groups: [] as unknown[], recentExpenses: [] as unknown[] }));

vi.mock("@/hooks/use-dashboard", () => ({
  useDashboard: () => ({
    loading: false,
    userId: "u1",
    profile: { display_name: "Sample", avatar_url: "", username: "sample" },
    groups: h.groups,
    recentExpenses: h.recentExpenses,
    balanceTotals: balanceTotalsByCurrency(
      h.groups as { net_balance: number; currency: string }[]
    ),
    displayName: "Sample",
    avatarUrl: "",
    handleSignOut: vi.fn(),
  }),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/en/dashboard",
}));

import { balanceTotalsByCurrency } from "@/lib/currency-totals";
import DashboardPage from "@/app/[locale]/dashboard/page";

const messages = (locale: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8"));

const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

function group(overrides: Record<string, unknown>) {
  return {
    group_id: "g1",
    group_name: "Sample group",
    currency: "USD",
    owner_id: "u1",
    created_at: daysAgo(400),
    last_activity_at: daysAgo(400),
    net_balance: 0,
    other_currency_balances: [],
    ...overrides,
  };
}

function bars(locale: "en" | "ar" = "en") {
  const { container } = render(
    <NextIntlClientProvider locale={locale} messages={messages(locale)}>
      <DashboardPage />
    </NextIntlClientProvider>
  );
  const element = container.querySelector('[data-testid="financial-view-bars"]');
  if (!element) throw new Error("financial view bars not found");
  return { text: element.textContent ?? "", container };
}

afterEach(cleanup);

describe("#171 the range selector filters on activity", () => {
  it("lists a group whose only activity is a settlement older than the recent-expense list", () => {
    // The reader caps recent_expenses, so this group is not in the list at all - which is exactly why
    // the activity time has to come from the reader rather than from that list.
    h.recentExpenses = [];
    h.groups = [
      group({
        group_id: "settled",
        group_name: "Settled only",
        created_at: daysAgo(200),
        last_activity_at: daysAgo(3),
        net_balance: -50,
      }),
    ];

    expect(bars().text).toContain("Set");
  });

  it("drops a group created inside the window that has had no activity since", () => {
    h.recentExpenses = [];
    h.groups = [
      group({
        group_id: "fresh",
        group_name: "Created yesterday",
        created_at: daysAgo(1),
        last_activity_at: daysAgo(200),
      }),
    ];

    expect(bars().text).not.toContain("Cre");
  });

  it("keeps the balances all-time and says so on the card", () => {
    // The range chooses which groups are listed, not what their balances mean: the same figure must
    // not mean something different under "Last 30 days".
    h.recentExpenses = [];
    h.groups = [
      group({ group_id: "a", group_name: "Alpha", last_activity_at: daysAgo(2), net_balance: -40 }),
    ];

    const { container, text } = bars();
    expect(text).toContain("Alp");
    expect(container.textContent).toContain(messages("en").dashboard.balancesAllTime);
  });

  it("says the same in Arabic", () => {
    h.recentExpenses = [];
    h.groups = [group({ group_id: "a", group_name: "Alpha", last_activity_at: daysAgo(2) })];

    expect(bars("ar").container.textContent).toContain(messages("ar").dashboard.balancesAllTime);
  });
});
