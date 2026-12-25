// @vitest-environment jsdom
// #112 slice 2: the analysis screen summed stored amounts as floats. These assertions read what the
// component actually renders for a group whose amounts are the ones floating point cannot add:
// 0.10 + 0.20 + 0.30 is 0.6000000000000001 as numbers, and the total has to read $0.60 because the
// rows were summed as integer minor units. KWD is here because it has three of them.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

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

  it("says so when a row could not be read, and does not divide the average by it", () => {
    // JPY has no minor unit, so ¥2,000.50 is not a yen amount and cannot join the total. The screen
    // has to say that rather than present ¥1,000 as the whole of a two-expense group ([API]'s
    // review), and the average has to divide the total by the rows it is made of, not by every row.
    const { container } = renderTab(
      [expense("1", 1000, "food"), expense("2", 2000.5, "food")],
      "JPY"
    );
    const plain = (container.textContent ?? "").replace(/\u00a0/g, " ");

    expect(plain).toContain("\u00a51,000");
    // One readable row, so the average is the total rather than half of it.
    expect(plain).toContain("Avg \u00a51,000");
    // The notice names the row that was left out, through the mocked translator's key.
    expect(plain).toContain('skippedNotice({"count":1})');
  });

  it("stays quiet when every row can be read", () => {
    const { container } = renderTab([expense("1", 1000, "food")], "JPY");
    expect(container.textContent ?? "").not.toContain("skippedNotice");
  });
});

// #619: `expenses.currency` is per row, and every figure on this screen read each row with the group's
// currency - a JPY row in a USD group counted a hundredfold and was added to the dollars. The screen is
// now one currency's: a foreign row is excluded from every figure, and a line under the header says
// which currencies are missing. These cases are one per site that reads an amount, so a future edit that
// puts a site back on the unfiltered list fails the case for that site rather than all of them at once.
describe("#619 the analysis figures are the group currency's, and say what they leave out", () => {
  const JPY_ROW = 777;

  function row(
    id: string,
    amount: number,
    options: Partial<Expense> & { currency?: string } = {}
  ): Expense {
    return {
      id,
      name: `expense ${id}`,
      amount,
      created_at: new Date().toISOString(),
      paid_by: "u1",
      category: "food",
      profiles: { full_name: "Owner", username: "owner", display_name: "Owner" },
      ...options,
    } as Expense;
  }

  const plain = (container: HTMLElement) => (container.textContent ?? "").replace(/\u00a0/g, " ");

  /** A USD row and a JPY row in the same category and period: the leak shows as 787.00. */
  const mixed = (extra: Expense[] = []) => [
    row("usd", 10),
    row("jpy", JPY_ROW, { currency: "JPY" }),
    ...extra,
  ];

  afterEach(cleanup);

  it("leaves the foreign row out of the summary total and names the currency it left out", () => {
    const { container } = renderTab(mixed(), "USD");
    const text = plain(container);

    expect(text).toContain("$10.00");
    expect(text).not.toContain("$787.00");
    // The notice, through the mocked translator, with the code isolated so it stays LTR in Arabic.
    expect(text).toContain("otherCurrenciesExcluded");
    expect(text).toContain("\u2068JPY\u2069");
  });

  it("leaves it out of the top category", () => {
    const { container } = renderTab(
      [row("usd", 10), row("jpy", JPY_ROW, { currency: "JPY", category: "travel" })],
      "USD"
    );
    const text = plain(container);

    // The top category is food at $10.00; a leak would make travel the top one at $777.00.
    expect(text).toContain("$10.00");
    expect(text).not.toContain("$777.00");
  });

  it("leaves it out of the category breakdown", () => {
    const { container } = renderTab(
      [row("usd-food", 10), row("usd-travel", 5, { category: "travel" }), row("jpy", JPY_ROW, { currency: "JPY" })],
      "USD"
    );
    const text = plain(container);

    expect(text).toContain("$10.00");
    expect(text).not.toContain("$787.00");
  });

  it("leaves it out of the top spenders", () => {
    const { container } = renderTab(
      [row("usd", 10), row("jpy", JPY_ROW, { currency: "JPY", paid_by: "u2" })],
      "USD"
    );
    const text = plain(container);

    // u2 paid only in yen, so u2 has no figure here at all rather than the largest one.
    expect(text).toContain("$10.00");
    expect(text).not.toContain("$777.00");
  });

  it("leaves it out of the period trend", () => {
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { container } = renderTab(
      [row("usd", 10), row("jpy", JPY_ROW, { currency: "JPY", created_at: yesterday })],
      "USD"
    );

    expect(plain(container)).not.toContain("$777.00");
  });

  it("leaves it out of the daily series", () => {
    const { container } = renderTab(
      [row("usd", 10), row("jpy", JPY_ROW, { currency: "JPY" })],
      "USD"
    );

    expect(plain(container)).not.toContain("$787.00");
  });

  it("leaves it out of the monthly series, which needs a range longer than a fortnight", () => {
    const { container } = renderTab(
      [row("usd", 10), row("jpy", JPY_ROW, { currency: "JPY" })],
      "USD"
    );
    // The trend's monthly branch only runs outside week/2weeks, so the range has to move first.
    const all = [...container.querySelectorAll("button")].find((b) => /all/i.test(b.textContent ?? ""));
    expect(all, "the all-time range button").toBeTruthy();
    fireEvent.click(all!);

    expect(plain(container)).not.toContain("$787.00");
  });

  it("leaves it out of the per-member paid and owed figures", () => {
    const { container } = renderTab(
      [
        row("usd", 10, {
          expense_splits: [
            { user_id: "u1", amount: 5, profiles: { display_name: "Owner" } },
            { user_id: "u2", amount: 5, profiles: { display_name: "Friend" } },
          ],
        }),
        row("jpy", JPY_ROW, { currency: "JPY", paid_by: "u2" }),
      ],
      "USD"
    );

    expect(plain(container)).not.toContain("$777.00");
  });

  it("leaves it out of the split shares", () => {
    const { container } = renderTab(
      [
        row("usd", 10, {
          expense_splits: [
            { user_id: "u1", amount: 5, profiles: { display_name: "Owner" } },
            { user_id: "u2", amount: 5, profiles: { display_name: "Friend" } },
          ],
        }),
        row("jpy", JPY_ROW, {
          currency: "JPY",
          expense_splits: [
            { user_id: "u1", amount: JPY_ROW / 2, profiles: { display_name: "Owner" } },
            { user_id: "u2", amount: JPY_ROW / 2, profiles: { display_name: "Friend" } },
          ],
        }),
      ],
      "USD"
    );

    expect(plain(container)).not.toContain("$777.00");
    expect(plain(container)).not.toContain("$388.50");
  });

  it("leaves it out of the top-expenses ordering", () => {
    const { container } = renderTab(
      [row("usd", 10), row("jpy", JPY_ROW, { currency: "JPY" })],
      "USD"
    );
    const text = plain(container);

    // The yen row is the largest by amount and must not lead the list as dollars.
    expect(text).not.toContain("$777.00");
  });

  it("leaves it out of the hour heatmap", () => {
    const morning = new Date();
    morning.setHours(9, 0, 0, 0);
    const evening = new Date();
    evening.setHours(21, 0, 0, 0);

    const { container } = renderTab(
      [
        row("usd", 10, { created_at: morning.toISOString() }),
        row("jpy", JPY_ROW, { currency: "JPY", created_at: evening.toISOString() }),
      ],
      "USD"
    );

    expect(plain(container)).not.toContain("$777.00");
  });
});
