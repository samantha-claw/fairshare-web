// @vitest-environment jsdom
// #475: a Latin group name with a bracket in it rendered with the bracket at the wrong end in the
// Arabic UI - `[E2E] UI check 23 Dec` read `UI check 23 Dec [E2E]` in the group header and in the
// type-to-confirm sentence. The bracket is a neutral character, so inside an RTL paragraph it takes
// the paragraph's direction and resolves to the far side of the run.
//
// Two render sites, two mechanisms, because they are different kinds of thing: the header holds the
// name in an element, so `<bdi>` isolates the run; the confirm sentence interpolates the name into a
// plain string, so the isolate characters U+2068 (FSI) / U+2069 (PDI) do it. FSI and not U+2066
// (LRI): LRI forces the run left-to-right, which fixes a Latin name and reverses an Arabic one.
//
// Everything here is asserted on what renders. jsdom has no bidi engine, so the glyph order itself is
// measured in a browser (see the PR capture); what these assert is that each site still hands the name
// to the layout isolated, which is the half a unit test can hold.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const FSI = "\u2068";
const PDI = "\u2069";
const NAME = "[E2E] UI check 23 Dec";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, string>) =>
    values ? `${key}:${Object.values(values).join(",")}` : key,
  useLocale: () => "ar",
  useFormatter: () => ({ number: (n: number) => String(n) }),
}));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "g1", locale: "ar" }),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => "/dashboard/groups/g1",
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ rpc: async () => ({ data: null, error: null }), auth: { getUser: async () => ({ data: { user: null }, error: null }) } }),
}));

// The page's own data layer, replaced with one group whose name carries a bracket. Every field the
// page reads is present, so the header renders for the same reason it renders in the app.
vi.mock("@/hooks/group", () => {
  const noop = () => {};
  const group = { id: "g1", name: "[E2E] UI check 23 Dec", owner_id: "u1", currency: "USD", created_at: "2026-12-01T00:00:00Z" };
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
import { SettingsModal } from "@/app/[locale]/dashboard/groups/[id]/_components/settings-modal";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const ar = JSON.parse(read("messages/ar.json"));
const en = JSON.parse(read("messages/en.json"));

const fill = (tpl: string, values: Record<string, string>) =>
  tpl.replace(/\{(\w+)\}/g, (whole, key: string) => values[key] ?? whole);

const settingsGroup = { id: "g1", name: NAME, owner_id: "u1", created_at: "2026-12-01T00:00:00Z", currency: "USD" } as never;

const modalProps = {
  isOpen: true,
  onClose: () => {},
  group: settingsGroup,
  members: [],
  isOwner: true,
  canLeave: false,
  myNetBalance: 0,
  deleteConfirmText: "",
  onDeleteConfirmTextChange: () => {},
  deletingGroup: false,
  leavingGroup: false,
  onDeleteGroup: () => {},
  onLeaveGroup: () => {},
};

afterEach(cleanup);

describe("#475 a group name keeps its own direction inside the Arabic UI", () => {
  it("renders the header name inside a bdi", () => {
    const { container } = render(<GroupPage />);

    const heading = container.querySelector("header h1");
    expect(heading).not.toBeNull();
    // The name reaches the layout as one isolated run, and the heading itself keeps the paragraph's
    // direction: a `dir` attribute here would move a Latin name to the left edge of the RTL header.
    expect(heading?.querySelector("bdi")?.textContent).toBe(NAME);
    expect(heading?.getAttribute("dir")).toBeNull();
  });

  it("renders the confirm sentence with the name isolated", () => {
    render(<SettingsModal {...modalProps} />);

    const field = screen.getByLabelText(`typeToConfirm:${FSI}${NAME}${PDI}`) as HTMLInputElement;
    // The whole rendered label: the instruction, and the name wrapped once, bracket inside.
    expect(field.labels?.[0].textContent).toBe(`typeToConfirm:${FSI}${NAME}${PDI}`);
    expect(field.labels?.length).toBe(1);
  });

  // #537: the two name sites this modal renders outside the confirm sentence. Both are the same
  // defect as the header, in the same file, and both are asserted on what renders.
  it("renders the Group Info name inside a bdi", () => {
    render(<SettingsModal {...modalProps} />);

    const label = screen.getByText("groupNameLabel");
    const value = label.nextElementSibling;
    expect(value?.querySelector("bdi")?.textContent).toBe(NAME);
    // The paragraph keeps the page's direction; only the run inside it is isolated.
    expect(value?.getAttribute("dir")).toBeNull();
  });

  it("isolates the name in the delete-confirm placeholder", () => {
    render(<SettingsModal {...modalProps} />);

    const field = screen.getByLabelText(`typeToConfirm:${FSI}${NAME}${PDI}`) as HTMLInputElement;
    // A placeholder is an attribute value, so it carries the characters rather than an element.
    expect(field.placeholder).toBe(`${FSI}${NAME}${PDI}`);
  });

  it("uses the Arabic sentence the fix assumes", () => {
    const sentence = fill(ar.groupSettings.typeToConfirm, { name: `${FSI}${NAME}${PDI}` });

    expect(sentence).toContain(`${FSI}${NAME}${PDI}`);
    expect(sentence).toContain(`${FSI}[E2E]`);
    expect(sentence).toContain(`Dec${PDI}`);
    expect((sentence.match(new RegExp(FSI, "g")) ?? []).length).toBe(1);
    expect((sentence.match(new RegExp(PDI, "g")) ?? []).length).toBe(1);
  });

  it("leaves the English sentence alone", () => {
    const sentence = fill(en.groupSettings.typeToConfirm, { name: NAME });
    expect(sentence).toContain(`"${NAME}"`);
    expect(sentence).not.toContain(FSI);
  });
});
