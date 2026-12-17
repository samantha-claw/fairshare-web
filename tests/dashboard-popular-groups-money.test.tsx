// @vitest-environment jsdom
// #69 - the Popular groups list printed `group.net_balance.toFixed(0)`: no currency, and the
// balance rounded to a whole number before it reached the screen. A 1,234.50 USD balance read
// "1235", so the same group showed a different number in this list than in the card above it, and
// nothing said which currency either number was in. The chart tooltip rounded the same way.
//
// These assert the rendered string, not that a formatter was called, because the bug was a raw
// number reaching the DOM and only the text can tell the two apart.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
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
    <a href={href} {...rest}>
      {children}
    </a>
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
    group_name: "Flatmates",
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

/**
 * The Popular groups rows, scoped to that card. The page lists the same group in more than one
 * place, and the balance defect was specific to this list, so a page-wide query for the group name
 * would find a row that was already correct and call the fix tested.
 */
function popularRow(name: string): HTMLElement {
  const heading = screen.getByRole("heading", { name: messages("en").dashboard.popularGroups });
  const card = heading.parentElement;
  if (!card) throw new Error("Popular groups card not found");
  const link = Array.from(card.querySelectorAll("a")).find((el) =>
    el.textContent?.includes(name)
  );
  if (!link) throw new Error(`no Popular groups row for ${name}`);
  return link as HTMLElement;
}

/** The bars the chart draws as active, by the class the highlight uses. */
function highlightedBars(): number {
  return document.querySelectorAll(".bg-text-primary.rounded-t-lg").length;
}

afterEach(() => {
  cleanup();
  h.groups = [];
});

describe("#69 Popular groups balances", () => {
  it("formats the balance with its currency instead of rounding it to a bare number", () => {
    h.groups = [group({ net_balance: 1234.5, currency: "USD" })];
    renderPage("en");

    const row = popularRow("Flatmates");
    // What the old code printed. If this is present the fix did not take.
    expect(row.textContent).not.toContain("1235");
    expect(row.textContent).toContain("$1,234.50");
  });

  it("keeps the decimals a stored balance carries, and the group's own currency", () => {
    h.groups = [group({ net_balance: -12.25, currency: "EGP" })];
    renderPage("en");

    // The old render was `toFixed(0)`, so this balance read "-12": both the decimals and the
    // currency code were gone. The exact string is the assertion, because "12.25" alone would also
    // match a render that dropped the currency.
    const row = popularRow("Flatmates");
    const text = (row.textContent ?? "").replace(/\u00a0/g, " ");
    expect(text).toContain("-EGP 12.25");
  });

  it("does not prefix a plus sign onto a negative balance", () => {
    h.groups = [group({ net_balance: -12.25, currency: "USD" })];
    renderPage("en");

    const row = popularRow("Flatmates");
    expect(row.textContent).toContain("-$12.25");
    expect(row.textContent).not.toContain("+");
  });

  it("keeps the plus sign the row already used for money owed to the user", () => {
    h.groups = [group({ net_balance: 40, currency: "USD" })];
    renderPage("en");

    const row = popularRow("Flatmates");
    expect(row.textContent).toContain("+$40.00");
  });

  it("formats the chart's active balance with the currency too, instead of a rounded bare number", () => {
    // The same defect had a second site: the amount drawn on the tallest bar used `toLocaleString`
    // with `maximumFractionDigits: 0`. One group makes it the tallest bar, so the line is rendered.
    h.groups = [group({ net_balance: 1234.5, currency: "USD" })];
    renderPage("en");

    const caption = screen.getByTestId("chart-active-balance");
    expect(caption.textContent).not.toContain("1,235");
    expect(caption.textContent).toContain("$1,234.50");
  });

  it("names the group whose balance the caption shows, and it is the highlighted bar", () => {
    h.groups = [
      group({ group_id: "g1", group_name: "Flatmates", net_balance: 40, currency: "USD" }),
      group({ group_id: "g2", group_name: "Trip", net_balance: -400, currency: "USD" }),
    ];
    renderPage("en");

    // 400 is the largest magnitude, so Trip is the highlighted bar and the caption's subject.
    const caption = screen.getByTestId("chart-active-balance");
    expect(caption.textContent).toContain("Trip");
    expect(caption.textContent).toContain("-$400.00");
    expect(caption.textContent).not.toContain("Flatmates");
    expect(highlightedBars()).toBe(1);
  });

  it("highlights only the bar the caption names when two groups tie", () => {
    // [API]'s case on #317: +100 and -100 both matched `Math.abs(net) === maxAbs`, so two bars were
    // drawn as active while the caption could only describe one of them.
    h.groups = [
      group({ group_id: "g1", group_name: "Alpha", net_balance: 100, currency: "USD" }),
      group({ group_id: "g2", group_name: "Beta", net_balance: -100, currency: "USD" }),
    ];
    renderPage("en");

    const caption = screen.getByTestId("chart-active-balance");
    const named = caption.textContent?.includes("Alpha") ? "Alpha" : "Beta";
    expect(highlightedBars()).toBe(1);
    expect(caption.textContent).toContain(named);
  });

  it("never truncates the caption, because the amount is what would be cut", () => {
    // Measured on #317: with `truncate`, a 327px card cut the end of the line, which is where the
    // amount sat behind the label - "Largest balance KW...". Nothing in the line may clip.
    h.groups = [group({ net_balance: 1234.5, currency: "KWD" })];
    renderPage("en");

    const caption = screen.getByTestId("chart-active-balance");
    expect(caption.className).not.toContain("truncate");
    for (const child of [caption, ...Array.from(caption.querySelectorAll("*"))]) {
      expect(child.className).not.toContain("truncate");
      expect(child.className).not.toContain("overflow-hidden");
    }
    // The line reads label, amount, group: the number sits next to the words that describe it, and
    // wrapping pushes the group name down rather than separating the label from its amount.
    const parts = Array.from(caption.children).map((el) => el.textContent ?? "");
    expect(parts).toHaveLength(3);
    expect(parts[0]).toContain(messages("en").dashboard.largestBalance);
    expect(parts[1]).toContain("KWD");
    expect(parts[2]).toContain("Flatmates");
    // The amount is one unit and may not break internally: a wrapped "KWD" with "1,234.500" on the
    // next line is a number separated from its currency, which is the defect class this caption is
    // here to avoid. The span has no overflow, so nowrap moves the whole amount rather than clipping.
    expect(caption.children[1].className).toContain("whitespace-nowrap");
    expect(caption.children[1].className).not.toContain("overflow");
  });

  it("keeps the amount out of the horizontally scrolling strip, where it was clipped", () => {
    // The bubble was absolutely positioned over the bar inside `overflow-x-auto`. A scroll container
    // clips on both axes, so on a narrow screen the first and last bubbles were cut in half. The
    // amount is in the card header now; this asserts nothing puts it back into the scroller.
    h.groups = [group({ net_balance: 1234.5, currency: "SDG" })];
    const { container } = renderPage("en");

    const caption = screen.getByTestId("chart-active-balance");
    const scroller = container.querySelector(".overflow-x-auto");
    expect(scroller).not.toBeNull();
    expect(scroller?.contains(caption)).toBe(false);
    expect(scroller?.textContent ?? "").not.toContain("1,234.50");
  });

  it("shows a dash rather than a rounded number when the balance is not an amount of its currency", () => {
    // A fractional JPY balance cannot exist: the old code turned it into "12" and the screen
    // claimed a real balance. The honest render is the same dash the rest of the app uses.
    h.groups = [group({ net_balance: 12.5, currency: "JPY" })];
    renderPage("en");

    const row = popularRow("Flatmates");
    expect(row.textContent).toContain("\u2014");
    expect(row.textContent).not.toContain("13");
  });
});
