// @vitest-environment jsdom
// #155 - the dashboard's spending card made four page-level decisions that only a render can pin:
// which direction word a bucket gets, which empty-state line appears when the only money is in
// another currency, which locale reaches the formatter, and that a negative bucket shows an absolute
// amount. The library tests beside it cover the maths, not the screen.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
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

function group(overrides: Record<string, unknown>) {
  return {
    group_id: "g1",
    group_name: "Sample group",
    currency: "USD",
    owner_id: "u1",
    created_at: new Date().toISOString(),
    net_balance: 0,
    other_currency_balances: [],
    ...overrides,
  };
}

function renderPage(locale: "en" | "ar") {
  return render(
    <NextIntlClientProvider locale={locale} messages={messages(locale)}>
      <DashboardPage />
    </NextIntlClientProvider>
  );
}

afterEach(cleanup);

describe("#155 the spending card", () => {
  it("uses the other-currencies empty state when every balance is in another currency", () => {
    h.groups = [group({ net_balance: 0, other_currency_balances: [{ currency: "EUR", net_balance: 40 }] })];
    const { container } = renderPage("en");
    const text = container.textContent ?? "";
    const en = messages("en");
    expect(text).toContain(en.dashboard.spendingBreakdownOtherCurrenciesOnly);
    expect(text).not.toContain(en.dashboard.spendingBreakdownNone);
  });

  it("does not narrow the empty state to one group's currency on a card that spans every group", () => {
    // #155 - the card aggregates all the user's groups, each with its own currency.
    for (const locale of ["en", "ar"] as const) {
      const messages = JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8"));
      expect(messages.dashboard.spendingBreakdownOtherCurrenciesOnly).not.toMatch(
        locale === "en" ? /this group's currency/i : /هذه المجموعة/
      );
    }
  });

  it("says there is no outstanding balance when there is none anywhere", () => {
    h.groups = [group({ net_balance: 0, other_currency_balances: [] })];
    const { container } = renderPage("en");
    const en = messages("en");
    expect(container.textContent ?? "").toContain(en.dashboard.spendingBreakdownNone);
  });

  it.each([
    [40, "owedToYou"],
    [-40, "youOwe"],
  ] as const)("gives a %s bucket the matching direction word, with the amount unsigned", (amount, key) => {
    h.groups = [group({ net_balance: 0, other_currency_balances: [{ currency: "EUR", net_balance: amount }] })];
    const { container } = renderPage("en");
    const en = messages("en");
    const rows = [...container.querySelectorAll("li")].map((row) => row.textContent ?? "");
    const row = rows.find((text) => text.includes("40.00") || text.includes("€")) ?? "";
    expect(row).toContain((en.dashboard as Record<string, string>)[key]);
    // Math.abs: a negative bucket must not print a minus sign beside a direction word.
    expect(row).not.toContain("-");
  });

  it("formats the row itself with the page's locale, not a hardcoded one", async () => {
    const { formatStoredAmount } = await import("@/lib/money");
    h.groups = [group({ net_balance: 0, other_currency_balances: [{ currency: "EUR", net_balance: 40 }] })];

    const rowText = (locale: "en" | "ar") => {
      const { container } = renderPage(locale);
      const row = [...container.querySelectorAll("li")].find((item) =>
        (item.textContent ?? "").includes("EUR") || (item.textContent ?? "").includes("€")
      );
      const text = row?.textContent ?? "";
      cleanup();
      return text;
    };

    // The assertion is the row's own string, in each locale. A page-wide digits check would be
    // satisfied by the zero totals, which is exactly the hole this closes.
    const arRow = rowText("ar");
    const enRow = rowText("en");
    const arAmount = formatStoredAmount(40, "EUR", "ar");
    const enAmount = formatStoredAmount(40, "EUR", "en");

    // The two locales render this currency differently: the Arabic form puts the amount first with a
    // right-to-left mark, the English form puts the symbol first. If they ever matched, the two
    // assertions below would be checking nothing, so that is pinned too.
    expect(arAmount).not.toBe(enAmount);
    expect(arRow).toContain(arAmount);
    expect(arRow).not.toContain(enAmount);
    expect(enRow).toContain(enAmount);
    expect(enRow).not.toContain(arAmount);
  });
});

describe("#224 a pending request older than 30 days", () => {
  it("formats its date with the page locale, not the runtime default", async () => {
    const { PendingRequests } = await import("@/app/[locale]/dashboard/friends/_components/pending-requests");
    const old = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
    const request = { request_id: "r1", sender_id: "s1", sender_username: "sample", sender_display_name: "Sample", sender_avatar_url: "", created_at: old };

    const ar = render(
      <NextIntlClientProvider locale="ar" messages={messages("ar")}>
        <PendingRequests incoming={[request]} outgoing={[]} loadingPending={false} acceptingId={null} decliningId={null} cancellingId={null} onAccept={vi.fn()} onDecline={vi.fn()} onCancel={vi.fn()} />
      </NextIntlClientProvider>
    );
    // #181: the app's answer is Latin digits in both locales, so the Arabic date keeps its Arabic words
    // and loses the Arabic-Indic numerals. Asserting the absence of `[٠-٩]` alone would pass on an empty
    // render, so the Arabic month word and the year are pinned beside it.
    const arText = ar.container.textContent ?? "";
    expect(arText).not.toMatch(/[٠-٩]/);
    expect(arText).toMatch(/[\u0600-\u06FF]/);
    expect(arText).toContain("2026");
    cleanup();

    const en = render(
      <NextIntlClientProvider locale="en" messages={messages("en")}>
        <PendingRequests incoming={[request]} outgoing={[]} loadingPending={false} acceptingId={null} decliningId={null} cancellingId={null} onAccept={vi.fn()} onDecline={vi.fn()} onCancel={vi.fn()} />
      </NextIntlClientProvider>
    );
    expect(en.container.textContent ?? "").not.toMatch(/[٠-٩]/);
  });
});

describe("#112 the other-currency buckets format exactly", () => {
  it("shows a dash, not a rounded figure, for a bucket that is not an amount of its currency", () => {
    // 1.2345 EUR is not an amount of euros. The old formatter rounded it into 1.23, a number that
    // cannot be right and cannot be told apart from a correct one; a dash says the value is absent.
    h.groups = [
      group({
        currency: "USD",
        net_balance: 0,
        other_currency_balances: [{ currency: "EUR", net_balance: 1.2345 }],
      }),
    ];
    const { container } = renderPage("en");
    const bucket = container.querySelector("li");
    if (!bucket) throw new Error("no other-currency bucket rendered");

    expect(bucket.textContent).toContain("—");
    expect(bucket.textContent).not.toContain("1.23");
  });
});
