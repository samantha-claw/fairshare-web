// @vitest-environment jsdom
// #609: the catalogue half of this class is guarded by tests/label-in-name.test.ts, which compares
// two catalogue strings and never reads a component - so a call site that renders one key as the
// visible label while naming the button from another stays green there. This is the other half: the
// page is rendered inside a real NextIntlClientProvider with the real catalogues, and the two
// header buttons this class is about are found by their catalogue names and each one's visible label
// is read out of the DOM and checked against its own aria-label.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "g1", locale: "en" }),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => "/dashboard/groups/g1",
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    rpc: async () => ({ data: null, error: null }),
    auth: { getUser: async () => ({ data: { user: null }, error: null }) },
  }),
}));
vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), confirm: vi.fn() }),
}));

vi.mock("@/hooks/group", () => {
  const noop = () => {};
  const group = { id: "g1", name: "Weekend trip", description: null, owner_id: "u1", currency: "USD", created_at: "2026-12-01T00:00:00Z" };
  const data = {
    group,
    members: [{ id: "u1", name: "Mu", balance: 0 }],
    otherMembers: [],
    expenses: [],
    balances: [],
    currencyBalances: [],
    simplifiedDebts: [],
    formerMembers: [],
    pendingSettlements: [],
    completedSettlements: [],
    allActivities: [],
    totalGroupExpensesMinor: 0,
    totalGroupExpensesSkipped: false,
    totalGroupExpensesByCurrency: [],
    currentUser: "u1",
    isOwner: true,
    canLeave: false,
    myNetBalance: 0,
    invite: null,
    loading: false,
    error: null,
    refetch: noop,
  };
  return {
    useGroupData: () => data,
    useGroupActivityLog: () => ({ activities: [], loading: false }),
    useGroupExpenses: () => ({
      category: "", editingExpenseId: null, expenseAmount: "", expenseName: "", initialAmount: "",
      initialSplits: [], isExpenseModalOpen: false, openAddExpenseModal: noop, openEditExpenseModal: noop,
      paidBy: "", setCategory: noop, setExpenseAmount: noop, setExpenseName: noop, setIsExpenseModalOpen: noop,
      setPaidBy: noop, splitType: "equal", submittingExpense: false, handleSaveExpense: noop, handleDeleteExpense: noop,
    }),
    useGroupSettlements: () => ({
      handleApproveSettlement: noop, handleDeleteSettlement: noop, handleInitiateSettlement: noop,
      handleRejectSettlement: noop, isSettleModalOpen: false, openSettleUpModal: noop, processingSettlementId: null,
      setIsSettleModalOpen: noop, setSettleAmount: noop, setSettleReceiver: noop, settleAmount: "", settleReceiver: "",
      submittingSettle: false,
    }),
    useGroupMembers: () => ({
      addingMember: false, handleAddMember: noop, handleRemoveMember: noop, invitableFriends: [],
      isMemberModalOpen: false, loadingFriends: false, openMemberModal: noop, searchTerm: "",
      setIsMemberModalOpen: noop, setSearchTerm: noop,
    }),
    useGroupSettings: () => ({
      deleteConfirmText: "", deleteError: null, deletingGroup: false, handleDeleteGroup: noop,
      handleLeaveGroup: noop, isSettingsModalOpen: false, leaveError: null, leavingGroup: false,
      setDeleteConfirmText: noop, setIsSettingsModalOpen: noop,
    }),
    useGroupRealtime: () => undefined,
  };
});

import GroupPage from "@/app/[locale]/dashboard/groups/[id]/page";

const read = (path: string) => JSON.parse(readFileSync(resolve(process.cwd(), path), "utf8"));
const catalogues: Array<[string, Record<string, unknown>]> = [
  ["en", read("messages/en.json")],
  ["ar", read("messages/ar.json")],
];

afterEach(cleanup);

describe("#609 the group header's share and settings buttons name themselves with the label they show", () => {
  it.each(catalogues)("names the share and settings buttons after the label they show in %s, read out of the DOM", (locale, messages) => {
    const { container } = render(
      <NextIntlClientProvider locale={locale} messages={messages as never}>
        <GroupPage />
      </NextIntlClientProvider>
    );

    // The two buttons this guard exists for, named by the catalogue rather than by a pair list: the
    // header renders child components with their own labelled buttons too, so the set is found by the
    // accessible name it should have rather than by counting the buttons on the page.
    const catalogue = (messages as { groupDetail?: Record<string, string> }).groupDetail ?? {};
    const expected = [catalogue.shareTitle, catalogue.settingsTitle].filter(Boolean) as string[];
    expect(expected.length).toBe(2);

    for (const ariaLabel of expected) {
      const button = container.querySelector(`header button[aria-label="${ariaLabel}"]`);
      // A missing button is a failure, not a skip: this case must not pass by finding nothing.
      expect(button).not.toBeNull();
      const visible = (button?.querySelector("span")?.textContent ?? "").trim();
      // An empty span is a failure too: an icon-only header button is the #601 defect, so skipping it
      // would let this case pass on exactly the bug it exists for.
      expect(visible.length).toBeGreaterThan(0);
      expect(ariaLabel).toContain(visible);
    }
  });
});
