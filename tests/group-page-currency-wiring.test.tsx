// @vitest-environment jsdom
// #299: the rules this change adds are only as good as the currency they are fed. Both money-reading
// hooks take the group's currency as an argument, and the page is the one place that argument is
// decided: `data.group?.currency || "USD"`. Nothing else asserted that line, so hardcoding a currency
// there left the whole suite green - the hooks were constructed directly by their own tests, always
// with the currency the test wanted.
//
// This renders the page with a non-USD group and reads the arguments the hooks actually received. It
// is a behavioural assertion on the wiring, not a source check: it does not care what the variable is
// called, only that the group's currency reaches both hooks. The child components and the tab chrome
// are stubbed, because what the page draws is not what this file is about.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

const h = vi.hoisted(() => ({
  expenses: vi.fn(),
  settlements: vi.fn(),
  /** The group the page will see. A non-USD code, so a hardcoded fallback cannot pass by luck. */
  groupCurrency: "JPY",
}));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "group-1" }) }));
vi.mock("@/i18n/navigation", () => ({ Link: "a" }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ rpc: async () => ({ data: null, error: null }) }),
}));

/* The page's own render tree is not under test here. */
vi.mock("@/components/ui/spinner", () => ({ Spinner: () => null }));
vi.mock("@/components/ui/tabs", () => ({
  Tabs: ({ children }: { children?: unknown }) => children ?? null,
  TabsContent: ({ children }: { children?: unknown }) => children ?? null,
  TabsList: ({ children }: { children?: unknown }) => children ?? null,
  TabsTrigger: ({ children }: { children?: unknown }) => children ?? null,
}));
vi.mock("@/components/ui/floating-action-menu", () => ({ FloatingActionMenu: () => null }));
vi.mock("@/components/export-button", () => ({ ExportButton: () => null }));
vi.mock("@/components/modals/qr/qr-share-modal", () => ({ QRShareModal: () => null }));
vi.mock("@/app/[locale]/dashboard/groups/[id]/_components/overview-tab", () => ({
  OverviewTab: () => null,
}));
vi.mock("@/app/[locale]/dashboard/groups/[id]/_components/settle-tab", () => ({
  SettleTab: () => null,
}));
vi.mock("@/app/[locale]/dashboard/groups/[id]/_components/analysis-tab", () => ({
  AnalysisTab: () => null,
}));
vi.mock("@/app/[locale]/dashboard/groups/[id]/_components/members-tab", () => ({
  MembersTab: () => null,
}));
vi.mock("@/app/[locale]/dashboard/groups/[id]/_components/expenses-tab", () => ({
  ExpensesTab: () => null,
}));
vi.mock("@/app/[locale]/dashboard/groups/[id]/_components/activity-tab", () => ({
  ActivityTab: () => null,
}));
vi.mock("@/app/[locale]/dashboard/groups/[id]/_components/activity-log-feed", () => ({
  GroupActivityFeed: () => null,
}));
vi.mock("@/app/[locale]/dashboard/groups/[id]/_components/add-member-modal", () => ({
  AddMemberModal: () => null,
}));
vi.mock("@/app/[locale]/dashboard/groups/[id]/_components/expense-modal", () => ({
  ExpenseModal: () => null,
}));
vi.mock("@/app/[locale]/dashboard/groups/[id]/_components/settle-modal", () => ({
  SettleModal: () => null,
}));
vi.mock("@/app/[locale]/dashboard/groups/[id]/_components/settings-modal", () => ({
  SettingsModal: () => null,
}));
vi.mock("@/app/[locale]/dashboard/groups/[id]/_components/all-expenses-modal", () => ({
  AllExpensesModal: () => null,
}));

/* The hooks, with the two money readers recording what they were handed. */
vi.mock("@/hooks/group", () => ({
  useGroupData: () => ({
    loading: false,
    error: null,
    group: { id: "group-1", name: "Tokyo", currency: h.groupCurrency },
    members: [],
    currentUser: "user-1",
    balances: [],
    // Everything the page reads off `data` during render: the arrays it takes `.length` of, and the
    // group itself. The rest it only passes down to the stubbed children.
    pendingSettlements: [],
    completedSettlements: [],
    expenses: [],
    allActivities: [],
    simplifiedDebts: [],
    otherMembers: [],
    formerMembers: [],
    currencyBalances: [],
    refetch: () => {},
  }),
  useGroupActivityLog: () => ({ refetch: () => {}, entries: [], loading: false }),
  useGroupExpenses: (...args: unknown[]) => {
    h.expenses(...args);
    return { openAddExpenseModal: () => {}, expenses: [], loading: false };
  },
  useGroupSettlements: (...args: unknown[]) => {
    h.settlements(...args);
    return { openSettleUpModal: () => {}, settlements: [], loading: false };
  },
  useGroupMembers: () => ({ openAddMemberModal: () => {}, members: [] }),
  useGroupSettings: () => ({ openSettingsModal: () => {} }),
  useGroupRealtime: () => {},
}));

import GroupDetailsPage from "@/app/[locale]/dashboard/groups/[id]/page";

afterEach(() => {
  cleanup();
  h.expenses.mockClear();
  h.settlements.mockClear();
});

describe("#299 the page hands the group's own currency to the hooks that read amounts", () => {
  it("passes the group's currency, not a fallback, to the expense and settlement hooks", () => {
    render(<GroupDetailsPage />);

    expect(h.expenses).toHaveBeenCalled();
    expect(h.settlements).toHaveBeenCalled();

    // `toContain` on the argument list rather than a position: the point is that the group's code
    // reaches the hook, not where in the signature it sits.
    expect(h.expenses.mock.calls[0]).toContain(h.groupCurrency);
    expect(h.settlements.mock.calls[0]).toContain(h.groupCurrency);
    // And that it is not the fallback: a page that hardcoded "USD" would satisfy neither of the two
    // assertions above, but this one names the failure for whoever breaks it next.
    expect(h.expenses.mock.calls[0]).not.toContain("USD");
    expect(h.settlements.mock.calls[0]).not.toContain("USD");
  });
});
