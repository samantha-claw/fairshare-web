// @vitest-environment jsdom
// #477: the archived list links into the group page, and nothing on that page read `archived`. A reader
// could open an archived group, see every write control, and have each action land on the database's
// refusal - a page full of buttons that cannot work and an error behind each one.
//
// The page now derives `archived` from the row `get_group_details` already returns and hands it to the
// tabs, which disable what would write. Disabled rather than removed: the reader still sees what the
// page offers, and nothing is left pressable that would fail.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => {
  const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
  return { useRouter: () => router };
});

vi.mock("@/i18n/navigation", () => {
  const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
  return { useRouter: () => router, Link: "a", usePathname: () => "/dashboard/groups/g" };
});

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));

import { ExpensesTab } from "@/app/[locale]/dashboard/groups/[id]/_components/expenses-tab";
import { MembersTab } from "@/app/[locale]/dashboard/groups/[id]/_components/members-tab";

const ME = "11111111-2222-3333-4444-555555555555";
const GROUP = { id: "99999999-8888-7777-6666-555555555555", name: "Trip", currency: "USD", owner_id: ME, created_at: "2026-01-01T00:00:00Z" };
const MEMBER = {
  id: ME,
  username: "mu",
  full_name: "Mu Salah",
  display_name: "Mu",
  avatar_url: "",
  role: "owner",
  profiles: { username: "mu", full_name: "Mu Salah", display_name: "Mu", avatar_url: "" },
};

const noop = () => {};

function expensesTab(readOnly?: boolean) {
  render(
    <ExpensesTab
      readOnly={readOnly}
      expenses={[]}
      onAddExpense={noop}
      currency="USD"
      currentUser={ME}
      isOwner
      onEditExpense={noop}
      onDeleteExpense={noop}
      onViewAll={noop}
    />
  );
}

function membersTab(readOnly?: boolean) {
  render(
    <MembersTab
      readOnly={readOnly}
      members={[MEMBER]}
      group={GROUP}
      isOwner
      onOpenAddModal={noop}
      onRemoveMember={noop}
      onOpenQRModal={noop}
    />
  );
}

afterEach(() => cleanup());

describe("#477 an archived group's page cannot be written to", () => {
  it("disables the add-expense control on an archived group", () => {
    expensesTab(true);
    const add = screen.getByText("addExpense").closest("button");
    expect(add, "the add-expense button is gone, not disabled").not.toBeNull();
    expect((add as HTMLButtonElement).disabled, "adding an expense is still pressable on an archived group").toBe(true);
  });

  it("leaves the add-expense control working on an active group", () => {
    expensesTab(false);
    const add = screen.getByText("addExpense").closest("button");
    expect((add as HTMLButtonElement).disabled).toBe(false);
  });

  it("disables adding a member and sharing the invite on an archived group", () => {
    membersTab(true);
    const add = screen.getByText("addMember").closest("button");
    const share = screen.getByText("shareGroup").closest("button");
    expect((add as HTMLButtonElement).disabled, "adding a member is still pressable").toBe(true);
    expect((share as HTMLButtonElement).disabled, "the invite is still shareable").toBe(true);
  });

  it("leaves both working on an active group", () => {
    membersTab(false);
    expect((screen.getByText("addMember").closest("button") as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByText("shareGroup").closest("button") as HTMLButtonElement).disabled).toBe(false);
  });
});
