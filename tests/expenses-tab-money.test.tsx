// @vitest-environment jsdom
// #112: the group's expense list is one of the screens that formats a stored amount with the
// currency it was stored in. Those screens now go through the exact formatter, so a JPY expense shows
// no decimals, a KWD expense shows three, and an amount that is not an amount of that currency shows
// a dash rather than a number rounded into existence.
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string) => key,
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: { children: React.ReactNode }) => <a {...props}>{children}</a>,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/en/dashboard/groups/g1",
}));

import { ExpensesTab } from "@/app/[locale]/dashboard/groups/[id]/_components/expenses-tab";
import type { Expense } from "@/types/group";

function expense(id: string, amount: number): Expense {
  return {
    id,
    name: `expense ${id}`,
    amount,
    created_at: "2026-12-16T00:00:00.000Z",
    paid_by: "u1",
    category: "food",
    profiles: { full_name: "Owner", username: "owner", display_name: "Owner" },
  };
}

function text(expenses: Expense[], currency: string): string {
  const { container } = render(
    <ExpensesTab
      expenses={expenses}
      onAddExpense={() => {}}
      currency={currency}
      currentUser="u1"
      isOwner
      onEditExpense={() => {}}
      onDeleteExpense={() => {}}
    />
  );
  return (container.textContent ?? "").replace(/\u00a0/g, " ");
}

describe("#112 the expense list formats each stored amount with its own currency", () => {
  it("keeps USD at two decimals", () => {
    const rendered = text([expense("1", 12.34)], "USD");

    expect(rendered).toContain("$12.34");
  });

  it("shows JPY with none and KWD with three", () => {
    expect(text([expense("1", 1234)], "JPY")).toContain("\u00a51,234");
    expect(text([expense("2", 1234)], "JPY")).not.toContain("\u00a51,234.00");
    expect(text([expense("3", 1.234)], "KWD")).toContain("KWD 1.234");
  });

  it("shows a dash for a value that is not an amount of that currency", () => {
    // Half a yen is not a yen amount.
    expect(text([expense("1", 2000.5)], "JPY")).toContain("\u2014");
  });
});
