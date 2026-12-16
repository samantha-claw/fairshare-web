// @vitest-environment jsdom
// #112 slice 2: the analysis screen summed stored amounts as floats. These assertions read what the
// component actually renders for a group whose amounts are the ones floating point cannot add:
// 0.10 + 0.20 + 0.30 is 0.6000000000000001 as numbers, and the total has to read $0.60 because the
// rows were summed as integer minor units. KWD is here because it has three of them.
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}(${JSON.stringify(values)})` : key,
}));

import { AnalysisTab } from "@/app/[locale]/dashboard/groups/[id]/_components/analysis-tab";
import type { Expense } from "@/types/group";

function expense(id: string, amount: number, category: Expense["category"]): Expense {
  return {
    id,
    name: `expense ${id}`,
    amount,
    // Inside the default "week" range so the rows are not filtered out.
    created_at: new Date().toISOString(),
    paid_by: "u1",
    category,
    profiles: { full_name: "Owner", username: "owner", display_name: "Owner" },
  };
}

function renderTab(expenses: Expense[], currency: string) {
  return render(
    <AnalysisTab
      expenses={expenses}
      balances={[]}
      currency={currency}
      currentUserId="u1"
    />
  );
}

describe("#112 slice 2: the analysis total is exact", () => {
  it("shows 0.10 + 0.20 + 0.30 as $0.60, not the float artifact", () => {
    // The value the old code handed the formatter.
    expect(0.1 + 0.2 + 0.3).not.toBe(0.6);

    const { container } = renderTab(
      [
        expense("1", 0.1, "food"),
        expense("2", 0.2, "food"),
        expense("3", 0.3, "travel"),
      ],
      "USD"
    );
    const text = container.textContent ?? "";

    expect(text).toContain("$0.60");
    expect(text).not.toContain("0.6000000000000001");
    // The average is display-only and rounds once: 60 minor units over 3 expenses.
    expect(text).toContain("Avg $0.20");
    // Each row keeps its own exact amount.
    expect(text).toContain("$0.10");
    expect(text).toContain("$0.30");
  });

  it("uses the currency's exponent, so a KWD total has three decimals", () => {
    const { container } = renderTab(
      [expense("1", 1.234, "food"), expense("2", 0.001, "food")],
      "KWD"
    );
    const plain = (container.textContent ?? "").replace(/\u00a0/g, " ");

    expect(plain).toContain("KWD 1.235");
    expect(plain).not.toContain("KWD 1.24");
  });
});
