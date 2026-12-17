// @vitest-environment jsdom
// #112: the profile's three money cards summed every group's net_balance and formatted the total with
// `undefined`, which fell back to USD - so a user with an EGP group and a USD group saw one number
// that was neither. These read the cards: one line per currency when the balances are mixed, and the
// single figure exactly as before when they are not.
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string) => key,
}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: { children: React.ReactNode }) => <a {...props}>{children}</a>,
}));

import { StatsWidgets } from "@/app/[locale]/dashboard/profile/_components/stats-widgets";
import { balanceTotalsByCurrency } from "@/lib/currency-totals";
import type { ProfileGroup, ProfileStats } from "@/types/profile";

const plain = (value: string) => value.replace(/\u00a0/g, " ");

function group(currency: string, net_balance: number): ProfileGroup {
  return {
    group_id: `${currency}-1`,
    group_name: `${currency} group`,
    currency,
    net_balance,
    created_at: "2026-12-16T00:00:00.000Z",
  };
}

function statsFor(groups: ProfileGroup[]): ProfileStats {
  return {
    totalGroups: groups.length,
    totalExpensesPaid: 0,
    balanceTotals: balanceTotalsByCurrency(groups),
  };
}

function card(groups: ProfileGroup[], which: "net" | "owed" | "owe"): string {
  const { container } = render(
    <StatsWidgets stats={statsFor(groups)} groups={groups} isOwnProfile />
  );
  const element = container.querySelector(`[data-testid="profile-stat-${which}"]`);
  if (!element) throw new Error(`card ${which} not found`);
  return plain(element.textContent ?? "");
}

describe("#112 the profile money cards do not add one currency to another", () => {
  it("shows one line per currency on the owed card", () => {
    const owed = card([group("EGP", 500), group("USD", 120)], "owed");

    expect(owed).not.toContain("620");
    expect(owed).toContain("EGP");
    expect(owed).toContain("$120.00");
    expect(owed).toContain("500.00");
  });

  it("keeps the single figure a single-currency user has always seen", () => {
    const owed = card([group("EGP", 500), group("EGP", 120)], "owed");

    expect(owed).toContain("+EGP 620.00");
    expect(owed).not.toContain("$");
  });

  it("nets within a currency rather than across them", () => {
    const net = card([group("EGP", 500), group("USD", -120)], "net");

    // The old number was 380 under whichever currency came first.
    expect(net).not.toContain("380");
    expect(net).toContain("EGP");
    expect(net).toContain("$120.00");
  });

  it("puts each side in the currency it was held in", () => {
    const groups = [group("EGP", -40), group("USD", 120)];

    expect(card(groups, "owe")).toContain("EGP 40.00");
    expect(card(groups, "owed")).toContain("$120.00");
  });

  it("prints the minus on a mixed net row, not just the colour", () => {
    // A balance owed by the user reads as owed to them if the sign is left to the colour alone.
    const net = card([group("EGP", 500), group("USD", -20)], "net");

    expect(net).toContain("\u2212$20.00");
    expect(net).toContain("+EGP 500.00");
  });

  it("says so when a balance could not be read, and does not present the rest as the whole", () => {
    // JPY has no minor unit, so 2000.5 yen is not a yen amount and cannot join the subtotals.
    const owed = card([group("JPY", 1000), group("JPY", 2000.5)], "owed");

    expect(owed).toContain("\u00a51,000");
    expect(owed).not.toContain("\u00a53,000");
  });

  it("stays quiet when every balance can be read", () => {
    const { container } = render(
      <StatsWidgets
        stats={statsFor([group("JPY", 1000)])}
        groups={[group("JPY", 1000)]}
        isOwnProfile
      />
    );

    expect(container.textContent ?? "").not.toContain("skippedBalances");
  });

  it("shows the skipped count when one balance could not be read", () => {
    const groups = [group("JPY", 1000), group("JPY", 2000.5)];
    const { container } = render(
      <StatsWidgets stats={statsFor(groups)} groups={groups} isOwnProfile />
    );

    expect(container.textContent ?? "").toContain('skippedBalances');
  });

  it("uses each currency's own exponent", () => {
    const owed = card([group("JPY", 1234), group("KWD", 1.234)], "owed");

    expect(owed).toContain("\u00a51,234");
    expect(owed).toContain("KWD 1.234");
  });
});
