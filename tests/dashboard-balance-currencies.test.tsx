// @vitest-environment jsdom
// #112: the two headline cards added every group's net_balance together and labelled the sum with
// the first group's currency, so a user with an EGP group and a USD group saw one number that was
// neither. These read the cards themselves - the group list below them also prints per-currency
// amounts, so a whole-widget assertion would pass whether or not the cards were fixed.
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string) => key,
}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: { children: React.ReactNode }) => <a {...props}>{children}</a>,
}));

import { OverviewWidget } from "@/app/[locale]/dashboard/_components/overview-widget";
import { balanceTotalsByCurrency } from "@/lib/currency-totals";
import type { GroupBalance } from "@/types/dashboard";

function group(id: string, currency: string, net_balance: number): GroupBalance {
  return {
    group_id: id,
    group_name: `group ${id}`,
    currency,
    net_balance,
    owner_id: "u1",
    created_at: "2026-12-16T00:00:00.000Z",
  };
}

const plain = (value: string) => value.replace(/\u00a0/g, " ");

function card(groups: GroupBalance[], side: "owe" | "owed"): string {
  const { container } = render(
    <OverviewWidget balanceTotals={balanceTotalsByCurrency(groups)} groups={groups} />
  );
  const element = container.querySelector(`[data-testid="balance-card-${side}"]`);
  if (!element) throw new Error(`card ${side} not found`);
  return plain(element.textContent ?? "");
}

describe("#112 the headline cards do not add one currency to another", () => {
  it("shows one line per currency on the owed card when the balances are mixed", () => {
    const owed = card([group("1", "EGP", 500), group("2", "USD", 120)], "owed");

    // The old code showed 620 under the first group's currency.
    expect(owed).not.toContain("620");
    expect(owed).toContain("EGP 500.00");
    expect(owed).toContain("$120.00");
  });

  it("keeps the single figure a single-currency user has always seen", () => {
    const owed = card([group("1", "EGP", 500), group("2", "EGP", 120)], "owed");

    expect(owed).toContain("EGP 620.00");
    expect(owed).not.toContain("$");
  });

  it("splits the two cards by currency rather than by direction alone", () => {
    const groups = [group("1", "EGP", -40), group("2", "USD", 120)];

    const owe = card(groups, "owe");
    const owed = card(groups, "owed");

    expect(owe).toContain("EGP 40.00");
    expect(owe).not.toContain("$120.00");
    expect(owed).toContain("$120.00");
    expect(owed).not.toContain("EGP");
  });

  it("says so when a balance could not be read", () => {
    const { container } = render(
      <OverviewWidget
        balanceTotals={balanceTotalsByCurrency([
          { currency: "JPY", net_balance: 1000 },
          { currency: "JPY", net_balance: 2000.5 },
        ])}
        groups={[group("1", "JPY", 1000), group("2", "JPY", 2000.5)]}
      />
    );

    expect(container.textContent ?? "").toContain("skippedBalances");
  });

  it("uses each currency's own exponent on the rows", () => {
    const owed = card([group("1", "JPY", 1234), group("2", "KWD", 1.234)], "owed");

    expect(owed).toContain("\u00a51,234");
    expect(owed).toContain("KWD 1.234");
  });

  it("shows a zero in a real currency when a side has no balance", () => {
    const owe = card([group("1", "EGP", 500)], "owe");

    expect(owe).toContain("EGP 0.00");
  });
});
