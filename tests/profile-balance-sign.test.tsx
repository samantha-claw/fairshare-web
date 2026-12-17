// @vitest-environment jsdom
// #112 slice 2 review: the profile's group row prints its own sign in front of the amount, so passing
// the signed balance to the formatter printed it twice - "−-$12.34". The row passes the absolute value
// now, matching the four sibling rows that already did.
//
// These read the group row itself rather than the whole card: the stats above it print their own signs
// on the cross-currency totals, which this change does not touch.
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

const stats: ProfileStats = {
  totalGroups: 1,
  totalExpensesPaid: 0,
  balanceTotals: balanceTotalsByCurrency([]),
};

function group(net_balance: number): ProfileGroup {
  return {
    group_id: "1",
    group_name: "group 1",
    currency: "USD",
    net_balance,
    created_at: "2026-12-16T00:00:00.000Z",
  };
}

/** The text of the group's own row, not the cards above it. */
function rowText(container: HTMLElement): string {
  const row = Array.from(container.querySelectorAll("a")).find((anchor) =>
    (anchor.textContent ?? "").includes("group 1")
  );
  if (!row) throw new Error("group row not found");
  return row.textContent ?? "";
}

describe("#112 the profile group row prints one sign", () => {
  it("renders a negative balance with a single minus", () => {
    const text = rowText(render(<StatsWidgets stats={stats} groups={[group(-12.34)]} isOwnProfile />).container);

    expect(text).toContain("−$12.34");
    expect(text).not.toContain("−-$12.34");
  });

  it("keeps the plus on a positive balance", () => {
    const text = rowText(render(<StatsWidgets stats={stats} groups={[group(12.34)]} isOwnProfile />).container);

    expect(text).toContain("+$12.34");
    expect(text).not.toContain("+-$12.34");
  });

  it("shows a zero balance without either sign", () => {
    const text = rowText(render(<StatsWidgets stats={stats} groups={[group(0)]} isOwnProfile />).container);

    expect(text).toContain("$0.00");
    expect(text).not.toContain("+$0.00");
    expect(text).not.toContain("−$0.00");
  });
});
