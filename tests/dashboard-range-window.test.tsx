// @vitest-environment jsdom
// #171 - the dashboard's range selector now filters on when a group was last used, and the card says
// which window the bars cover so the list is not read as the money. The filter itself is unit-tested
// beside this file (tests/dashboard-range.test.ts) and the reader's field by
// supabase/tests/dashboard_last_activity.sql; what only a render can pin is that the page is wired to
// them, and that the caption follows the selection rather than being a fixed label.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const h = vi.hoisted(() => ({ groups: [] as unknown[] }));

vi.mock("@/hooks/use-dashboard", () => ({
  useDashboard: () => ({
    loading: false,
    userId: "u1",
    profile: { display_name: "Sample", avatar_url: "", username: "sample" },
    groups: h.groups,
    recentExpenses: [],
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

// Real clock: the page filters with Date.now() at render, so a frozen constant would drift from it.
const NOW = Date.now();
const daysAgo = (days: number) => new Date(NOW - days * 24 * 60 * 60 * 1000).toISOString();

function group(
  name: string,
  created_at: string,
  last_activity_at: string | null
) {
  return {
    group_id: name.toLowerCase(),
    group_name: name,
    currency: "USD",
    owner_id: "u1",
    created_at,
    last_activity_at,
    net_balance: 0,
    other_currency_balances: [],
  };
}

// Four groups, one per case #171 turns on. Three are a year old and differ only in when they were used;
// the fourth is a day old and has never been used.
function fixture() {
  h.groups = [
    group("Ancient", daysAgo(400), daysAgo(3)),
    group("Fresh", daysAgo(2), daysAgo(1)),
    group("Midway", daysAgo(400), daysAgo(20)),
    group("Empty", daysAgo(1), null),
  ];
}

function renderPage(locale: "en" | "ar" = "en") {
  return render(
    <NextIntlClientProvider locale={locale} messages={messages(locale)}>
      <DashboardPage />
    </NextIntlClientProvider>
  );
}

// The bars carry the group's name, and the caption sits immediately above them - so this scopes to
// the filtered strip rather than to the whole page, which also lists every group unfiltered in the
// Popular Groups card.
function chart(container: HTMLElement) {
  const caption = container.querySelector('[data-testid="chart-range-caption"]');
  return { caption: caption?.textContent ?? "", strip: caption?.nextElementSibling?.textContent ?? "" };
}

afterEach(cleanup);

describe("#171 the dashboard's range selector", () => {
  it("lists groups by when they were used, not by when they were created", () => {
    fixture();
    const { container } = renderPage();
    const { strip } = chart(container);

    // A year old and used three days ago: the case the old filter dropped off the dashboard.
    expect(strip).toContain("Anc");
    // Created yesterday and never used: the case the old filter put on it.
    expect(strip).not.toContain("Emp");
    // Used twenty days ago, so it belongs under 30 and not under 7.
    expect(strip).not.toContain("Mid");
  });

  it("names the window the bars cover, and follows the selector", () => {
    fixture();
    const en = messages("en");
    const { container } = renderPage();

    expect(chart(container).caption).toContain("2 groups");
    expect(chart(container).caption).toContain(en.dashboard.last7Days);

    const select = container.querySelector("select") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "30" } });

    expect(chart(container).caption).toContain("3 groups");
    expect(chart(container).caption).toContain(en.dashboard.last30Days);
    expect(chart(container).strip).toContain("Mid");
    // Still excluded: a group with no activity is in no window, however wide.
    expect(chart(container).strip).not.toContain("Emp");
  });

  it("leaves the money labelled as the balance it is, with no window on it", () => {
    // Decision 1 in the PR: the range picks which groups are listed, not what their balances mean. The
    // caption is the only thing that gained a window; the total's own label is untouched.
    fixture();
    const en = messages("en");
    const { container } = renderPage();

    const labels = [...container.querySelectorAll("span")]
      .map((span) => span.textContent ?? "")
      .filter((text) => text.includes(en.dashboard.netBalance));

    expect(labels).toContain(en.dashboard.netBalance);
    for (const label of labels) {
      expect(label).not.toContain(en.dashboard.last7Days);
      expect(label).not.toContain(en.dashboard.last30Days);
    }
  });

  it("reads the caption from the catalog in Arabic too", () => {
    fixture();
    const ar = messages("ar");
    const { container } = renderPage("ar");
    expect(chart(container).caption).toContain(ar.dashboard.last7Days);
    expect(chart(container).caption).not.toContain(messages("en").dashboard.last7Days);
  });
});

describe("#171 the caption and the bar labels say what they mean", () => {
  it("says the window is empty rather than that the account has no groups", () => {
    // One group, used twenty days ago: it exists, and it is not in the 7-day window.
    h.groups = [group("Ancient", daysAgo(400), daysAgo(20))];
    const { container } = renderPage();
    const { caption, strip } = chart(container);

    expect(caption).toContain("No activity in this window");
    expect(caption).toContain("Last 7 days");
    // The defect: a user with a group was told they had none.
    expect(caption).not.toContain("No groups yet");
    expect(strip).toBe("");
  });

  it("still says there are no groups when there really are none", () => {
    h.groups = [];
    const { container } = renderPage();
    expect(chart(container).caption).toContain("No groups yet");
  });

  it("names a single bar's group in full instead of cutting it to three characters", () => {
    h.groups = [group("Ancient", daysAgo(400), daysAgo(3))];
    const { container } = renderPage();
    const { strip } = chart(container);

    expect(strip).toContain("Ancient");
    expect(strip).not.toBe("Anc");
    const label = container.querySelector("[title='Ancient']");
    expect(label, "the bar label does not carry the full name as its title").not.toBeNull();
  });
});
