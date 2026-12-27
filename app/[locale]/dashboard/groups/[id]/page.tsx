"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { useState, useCallback } from "react";
import { useParams } from "next/navigation";
import { Link } from "@/i18n/navigation";
import { useTranslations, useLocale } from "next-intl";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FloatingActionMenu } from "@/components/ui/floating-action-menu";
import { createClient } from "@/lib/supabase/client";
import { Archive, QrCode, Settings, Receipt, Handshake } from "lucide-react";
import { ExportButton } from "@/components/export-button";
import type { GroupExportData } from "@/lib/export-shared";
import { directionFor } from "@/lib/direction";
import { isArchivedGroupRefusal } from "@/lib/group-archive";

// ── Hooks ─────────────────────────────────────────
import {
  useGroupData,
  useGroupExpenses,
  useGroupSettlements,
  useGroupMembers,
  useGroupSettings,
  useGroupRealtime,
  useGroupActivityLog,
} from "@/hooks/group";

// ── Tab Components ─────────────────────────────────
import { OverviewTab } from "./_components/overview-tab";
import { TruncatedRun } from "./_components/truncated-run";
import { firstStrongDirection } from "@/lib/text-direction";
import { SettleTab } from "./_components/settle-tab";
import { AnalysisTab } from "./_components/analysis-tab";
import { MembersTab } from "./_components/members-tab";

// ── Existing Components ────────────────────────────
import { ExpensesTab } from "./_components/expenses-tab";
import { ActivityTab } from "./_components/activity-tab";
import { GroupActivityFeed } from "./_components/activity-log-feed";
import { AddMemberModal } from "./_components/add-member-modal";
import { ExpenseModal } from "./_components/expense-modal";
import { SettleModal } from "./_components/settle-modal";
import { SettingsModal } from "./_components/settings-modal";
import { QRShareModal } from "@/components/modals/qr/qr-share-modal";
import { buildJoinUrl } from "@/lib/join/invite-link";
import { AllExpensesModal } from "./_components/all-expenses-modal";

// ==========================================
// 🎨 PAGE
// ==========================================
export default function GroupDetailsPage() {
  const params = useParams();
  const groupId = params.id as string;
  const supabase = createClient();
  const t = useTranslations();
  const locale = useLocale();

  /* ── Compose focused hooks ───────────────────────────── */
  const data = useGroupData(groupId);
  const activityLog = useGroupActivityLog(groupId);
  // #299: both hooks read an amount, so both need the currency it is in. `data.group` is null until
  // the fetch lands; the fallback matches the one the derived constant below uses.
  const groupCurrency = data.group?.currency || "USD";
  // #477: `archive_group` sets `archived_at`, `get_group_details` returns it with the row, and every
  // writer refuses with P0256 from then on. The page reads it once and hands it down, so no control
  // here can be pressed and fail: an archived group is read-only, not a page full of errors.
  const archived = Boolean(data.group?.archived_at);
  const expenseCtl = useGroupExpenses(
    groupId,
    data.members,
    data.refetch,
    data.currentUser || "",
    groupCurrency
  );
  const settleCtl = useGroupSettlements(groupId, data.currentUser, data.refetch, groupCurrency);
  const memberCtl = useGroupMembers(groupId, data.members, data.refetch);
  const settingsCtl = useGroupSettings(
    groupId,
    data.group,
    data.currentUser,
    data.balances
  );
  // The activity list is fed by its own query, so a realtime event has to refresh both: the group
  // data and the rows this tab renders. Without this the transfer that #252 records would only appear
  // after a reload.
  useGroupRealtime(groupId, () => {
    data.refetch();
    activityLog.refetch();
  });

  /* ── Page-local UI state ─────────────────────────────── */
  const [activeTab, setActiveTab] = useState("overview");
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [isAllExpensesModalOpen, setIsAllExpensesModalOpen] = useState(false);
  const [localToken, setLocalToken] = useState<string | null>(null);

  /* ── Reset invite token ──────────────────────────────── */
  const handleResetToken = useCallback(async () => {
    const { data: rpcData, error } = await supabase.rpc(
      "reset_group_invite_token",
      { p_group_id: data.group!.id }
    );
    if (error) {
      console.error("Reset token RPC error:", error);
      // #477: reset_group_invite_token calls assert_group_active, so an archived group refuses a new
      // invite with P0256 and the reader gets the archive sentence rather than the raw message.
      throw new Error(isArchivedGroupRefusal(error) ? t('toasts.archivedReadOnly') : error.message);
    }
    const newToken = typeof rpcData === "string" ? rpcData : rpcData?.token;
    if (newToken) {
      setLocalToken(newToken);
    } else {
      throw new Error("No token returned from reset");
    }
  }, [supabase, data.group]);

  /* ── Loading ─────────────────────────────────────────── */
  if (data.loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface-2">
        <div className="flex items-center gap-2 text-text-secondary">
          <Spinner className="h-5 w-5" />
          {t('common.loading')}
        </div>
      </div>
    );
  }

  /* ── Error ───────────────────────────────────────────── */
  if (data.error || !data.group) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface-2">
        <div className="rounded-2xl bg-surface p-8 text-center shadow-lg">
          <h2 className="text-xl font-semibold text-negative">
            {data.error === "not-found"
              ? t('groups.groupNotFound')
              : t('errors.errorLoading', { context: t('groups.title') })}
          </h2>
          {/* #160 — a link, not a history-back button, so the way out of a dead group URL is a URL
              a user can share or open in a new tab, and the label says where it goes. */}
          <Link
            href="/dashboard/groups"
            className="mt-4 inline-block text-text-primary hover:underline"
          >
            {t('groups.backToGroups')}
          </Link>
        </div>
      </div>
    );
  }

  /* ── Derived constants ───────────────────────────────── */
  const currency = data.group.currency || "USD";
  // #34/#268: get_group_details no longer returns a token to anyone. A shareable link exists only
  // after the owner mints one in this session, and it is built only from that token, so a tokenless
  // link can never be produced or handed out.
  const activeToken = localToken;
  const shareUrl =
    typeof window !== "undefined"
      ? buildJoinUrl(window.location.origin, data.group.id, activeToken)
      : "";

  /* ── FAB Options ─────────────────────────────────────── */
  // #346: these are actions, not the tabs above them. Reusing `groupTabs.*` made the primary action
  // read "Expenses", which is navigation, and it duplicated the tab name two rows up. The pair lives
  // in its own `groupActions` block so both languages say what the action does: Arabic `balances.settleUp`
  // is "تسوية" against a tab that reads "التسوية", which is the same collision in another alphabet.
  const fabOptions = [
    {
      label: t('groupActions.addExpense'),
      onClick: expenseCtl.openAddExpenseModal,
      Icon: <Receipt className="h-4 w-4" />,
    },
    {
      label: t('groupActions.settleUp'),
      onClick: settleCtl.openSettleUpModal,
      Icon: <Handshake className="h-4 w-4" />,
    },
  ];

  /* ── Render ──────────────────────────────────────────── */
  return (
    <div className="min-h-screen bg-surface-2 md:pb-10">
      {/* ── Header ───────────────────────────────────── */}
      <header className="sticky top-0 z-40 border-b border-border bg-surface px-4 py-4">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            {/* #475: a Latin group name inside the Arabic UI is one run dropped into an RTL
                paragraph, so a bracket in it - a neutral character - takes the paragraph's direction
                and lands at the other end of the name (`[E2E] UI check` reads `UI check [E2E`).
                `<bdi>` isolates the run and nothing else. `dir="auto"` on the heading would fix the
                bracket too, but it also gives the whole heading the name's direction, which moves a
                Latin name to the left edge of an RTL layout - a layout change the defect does not
                ask for. The confirm sentence in the settings modal cannot use either: it is an
                interpolated string, not an element, so it uses the isolate characters instead. */}
            {/* #587: the cut is made against the run's direction rather than the paragraph's, so a
                Latin name keeps its beginning and the ellipsis follows its last visible character.
                `dir="auto"` would do it too and was declined in #475: it moves a Latin name to the
                left edge of the RTL layout. */}
            {/* #590: `overflow-hidden` and no `text-overflow`, so the component's cut is the only
                ellipsis that can appear. With `truncate`, a cut a pixel wider than the box let the
                browser draw its own marker at the block's inline end - the wrong end in an RTL
                heading - which is the defect this component exists to remove. */}
            <TruncatedRun
              text={data.group.name}
              className="overflow-hidden whitespace-nowrap text-xl font-bold text-text-primary"
            />
            <p className="text-sm text-text-secondary">
              {data.members.length} {data.members.length !== 1 ? t('common.members') : t('common.member')} ·{" "}
              {currency}
            </p>
            {/* #474: the description the create form asks for was written to the database and rendered
                nowhere, so the field went nowhere. It lives here rather than in a tab because the
                header is the only surface on screen for every tab, and a description is orientation
                for someone who has just opened the group. Two lines, then the clamp: the header shares
                this band with the balance summary, and a long description must not push it down.
                `<bdi>` for the same reason the name has it - this is a user-authored run, so a Latin
                description carrying a bracket would reorder inside the Arabic page's RTL paragraph
                (#475). Nothing renders when the group has none: `create_group` stores NULL rather
                than an empty string, so the guard is a truthiness check and needs no trim. */}
            {/* #593: the direction is computed from the description's own first strong character
                rather than left to `dir="auto"`, which cannot see through the `<bdi>` below and falls
                back to LTR - which put every native Arabic description left-aligned. */}
            {data.group.description && (
              <p
                className="mt-1 line-clamp-2 break-words text-sm text-text-secondary"
                dir={firstStrongDirection(data.group.description) ?? undefined}
              >
                <bdi>{data.group.description}</bdi>
              </p>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <ExportButton
              data={{
                group: data.group,
                members: data.members,
                expenses: data.expenses,
                balances: data.balances,
                currencyBalances: data.currencyBalances,
                plan: data.simplifiedDebts,
                formerMembers: data.formerMembers,
                pendingSettlements: data.pendingSettlements,
                completedSettlements: data.completedSettlements,
                totalGroupExpensesMinor: data.totalGroupExpensesMinor,
                currentUserId: data.currentUser,
                locale,
              } as GroupExportData}
            />
            <button
              onClick={() => setIsShareModalOpen(true)}
              disabled={archived}
              className="flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-2 text-sm font-medium text-text-primary transition-all hover:bg-surface-2 disabled:opacity-50"
              title={t('groupDetail.shareTitle')}
              // #601: the label below is hidden by a breakpoint, so below sm this button is an icon
              // with nothing to name it. `title` is not an accessible name on touch and is not the
              // name every assistive technology exposes, so the name is set explicitly.
              aria-label={t('groupDetail.shareTitle')}
            >
              <QrCode className="h-4 w-4" />
              <span className="hidden sm:inline">{t('groupDetail.share')}</span>
            </button>
            <button
              onClick={() => settingsCtl.setIsSettingsModalOpen(true)}
              disabled={archived}
              className="flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-2 text-sm font-medium text-text-secondary transition-all hover:bg-surface-2 disabled:opacity-50"
              title={t('groupDetail.settingsTitle')}
              // #601: the only route to group settings on a phone, so it has to have a name there.
              aria-label={t('groupDetail.settingsTitle')}
            >
              <Settings className="h-4 w-4" />
              <span className="hidden sm:inline">{t('groupDetail.settings')}</span>
            </button>
          </div>
        </div>
      </header>

      {/* #477: the archived list linked here and this page rendered every write control, so a reader
          could open an archived group and have each action land on a refusal. The banner says why the
          controls below it are inert, in the reader's own language. */}
      {archived && (
        <div role="status" className="border-b border-border bg-surface-2 px-4 py-3">
          <div className="mx-auto flex max-w-4xl items-start gap-2 text-sm text-text-secondary">
            <Archive className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p>{t('groupDetail.archivedNotice')}</p>
          </div>
        </div>
      )}

      {/* ── Tabs ─────────────────────────────────────── */}
      <div className="mx-auto max-w-4xl px-4">
        <Tabs
          value={activeTab}
          onValueChange={setActiveTab}
          // #498: the Radix Root defaults to ltr, so the tab strip and every panel under it laid out
          // LTR in Arabic while the page header above them was RTL. Passing the page direction here
          // fixes the strip and the panels together, and the arrow keys with them.
          dir={directionFor(locale)}
          className="w-full"
        >
          {/* #282: at 390px six tabs cannot fit one row, and the strip scrolled with nothing saying so.
              LEAD ruled the shape: two rows, labels visible in EN and AR, nothing hidden behind overflow.
              `flex-wrap` at the usage rather than a change to `components/ui/tabs.tsx`, so the primitive
              keeps its single-row behaviour for any future tablist that wants it. */}
          <TabsList className="mt-4 flex-wrap">
            <TabsTrigger value="overview">{t('groupTabs.overview')}</TabsTrigger>
            <TabsTrigger value="expenses">
              {t('groupTabs.expenses')}
            </TabsTrigger>
            <TabsTrigger
              value="settle"
              badge={data.pendingSettlements.length || undefined}
            >
              {t('groupTabs.settle')}
            </TabsTrigger>
            <TabsTrigger value="activity">{t('groupTabs.activity')}</TabsTrigger>
            <TabsTrigger value="analysis">{t('groupTabs.analysis')}</TabsTrigger>
            <TabsTrigger value="members">{t('groupTabs.members')}</TabsTrigger>
          </TabsList>

          <TabsContent value="overview">
            <OverviewTab
              totalGroupExpensesMinor={data.totalGroupExpensesMinor}
              totalGroupExpensesSkipped={data.totalGroupExpensesSkipped}
              totalGroupExpensesByCurrency={data.totalGroupExpensesByCurrency}
              myNetBalance={data.myNetBalance}
              balances={data.currencyBalances}
              currency={currency}
              currentUserId={data.currentUser}
            />
          </TabsContent>

          <TabsContent value="expenses">
            <ExpensesTab
              readOnly={archived}
              expenses={data.expenses}
              onAddExpense={expenseCtl.openAddExpenseModal}
              currency={currency}
              currentUser={data.currentUser}
              isOwner={data.isOwner}
              onEditExpense={expenseCtl.openEditExpenseModal}
              onDeleteExpense={expenseCtl.handleDeleteExpense}
              onViewAll={() => setIsAllExpensesModalOpen(true)}
            />
          </TabsContent>

          <TabsContent value="settle">
            <SettleTab
              readOnly={archived}
              transfers={data.simplifiedDebts}
              members={data.members}
              formerMembers={data.formerMembers}
              pendingSettlements={data.pendingSettlements}
              currentUser={data.currentUser}
              currency={currency}
              processingSettlementId={settleCtl.processingSettlementId}
              onApprove={settleCtl.handleApproveSettlement}
              onReject={settleCtl.handleRejectSettlement}
              onDelete={settleCtl.handleDeleteSettlement}
              onSettleUp={settleCtl.openSettleUpModal}
            />
          </TabsContent>

          <TabsContent value="activity">
            <div className="space-y-6 rounded-2xl border border-border bg-surface p-6">
              <GroupActivityFeed
                rows={activityLog.rows}
                members={data.members}
                formerMembers={data.formerMembers}
                loading={activityLog.loading}
                failed={activityLog.failed}
              />
              <ActivityTab allActivities={data.allActivities} currency={currency} />
            </div>
          </TabsContent>

          <TabsContent value="analysis">
            <AnalysisTab expenses={data.expenses} balances={data.balances} currency={currency} currentUserId={data.currentUser} />
          </TabsContent>

          <TabsContent value="members">
            <MembersTab
              readOnly={archived}
              members={data.members}
              group={data.group}
              isOwner={data.isOwner}
              onOpenAddModal={memberCtl.openMemberModal}
              onRemoveMember={memberCtl.handleRemoveMember}
              onOpenQRModal={() => setIsShareModalOpen(true)}
            />
          </TabsContent>
        </Tabs>
      </div>

      {/* ── Floating Action Button ─────────────────────── */}
      {/* #477: both FAB entries write - one adds an expense, one settles - so an archived group gets
          no FAB at all rather than a menu whose two choices both refuse. */}
      {archived ? null : <FloatingActionMenu options={fabOptions} />}

      {/* ── Modals ───────────────────────────────────── */}
      <AddMemberModal
        isOpen={memberCtl.isMemberModalOpen}
        onClose={() => memberCtl.setIsMemberModalOpen(false)}
        invitableFriends={memberCtl.invitableFriends}
        loadingFriends={memberCtl.loadingFriends}
        addingMember={memberCtl.addingMember}
        searchTerm={memberCtl.searchTerm}
        onSearchTermChange={memberCtl.setSearchTerm}
        onAddMember={memberCtl.handleAddMember}
      />

      <ExpenseModal
        isOpen={expenseCtl.isExpenseModalOpen}
        onClose={() => expenseCtl.setIsExpenseModalOpen(false)}
        editingExpenseId={expenseCtl.editingExpenseId}
        expenseName={expenseCtl.expenseName}
        onExpenseNameChange={expenseCtl.setExpenseName}
        expenseAmount={expenseCtl.expenseAmount}
        onExpenseAmountChange={expenseCtl.setExpenseAmount}
        members={data.members}
        submitting={expenseCtl.submittingExpense}
        onSubmit={expenseCtl.handleSaveExpense}
        currency={currency}
        paidBy={expenseCtl.paidBy}
        onPaidByChange={expenseCtl.setPaidBy}
        currentUserId={data.currentUser || ""}
        initialSplitType={
          expenseCtl.splitType === "equal"
            ? "equal"
            : expenseCtl.splitType === "percentage"
            ? "percentage"
            : expenseCtl.splitType === "shares"
            ? "shares"
            : "exact"
        }
        initialSplits={expenseCtl.initialSplits}
        initialAmount={expenseCtl.initialAmount}
        category={expenseCtl.category}
        onCategoryChange={expenseCtl.setCategory}
      />

      <SettleModal
        isOpen={settleCtl.isSettleModalOpen}
        onClose={() => settleCtl.setIsSettleModalOpen(false)}
        otherMembers={data.otherMembers}
        settleReceiver={settleCtl.settleReceiver}
        onReceiverChange={settleCtl.setSettleReceiver}
        settleAmount={settleCtl.settleAmount}
        onAmountChange={settleCtl.setSettleAmount}
        currency={currency}
        submitting={settleCtl.submittingSettle}
        onSubmit={settleCtl.handleInitiateSettlement}
      />

      <SettingsModal
        archived={archived}
        isOpen={settingsCtl.isSettingsModalOpen}
        onClose={() => settingsCtl.setIsSettingsModalOpen(false)}
        group={data.group}
        members={data.members}
        isOwner={data.isOwner}
        canLeave={data.canLeave}
        myNetBalance={data.myNetBalance}
        deleteConfirmText={settingsCtl.deleteConfirmText}
        onDeleteConfirmTextChange={settingsCtl.setDeleteConfirmText}
        deletingGroup={settingsCtl.deletingGroup}
        archiving={settingsCtl.archiving}
        archiveError={settingsCtl.archiveError}
        onArchiveGroup={settingsCtl.archiveGroup}
        deleteError={settingsCtl.deleteError}
        leavingGroup={settingsCtl.leavingGroup}
        leaveError={settingsCtl.leaveError}
        transferring={settingsCtl.transferring}
        transferError={settingsCtl.transferError}
        onTransferOwnership={settingsCtl.handleTransferOwnership}
        onTransferred={data.refetch}
        onDeleteGroup={settingsCtl.handleDeleteGroup}
        onLeaveGroup={settingsCtl.handleLeaveGroup}
        onCurrencyChanged={data.refetch}
        onDescriptionChanged={data.refetch}
      />

      <QRShareModal
        isOpen={isShareModalOpen}
        onClose={() => setIsShareModalOpen(false)}
        value={shareUrl}
        title={data.group.name}
        subtitle={`${data.members.length} ${data.members.length !== 1 ? t('common.members') : t('common.member')} · ${currency}`}
        type="group"
        isOwner={data.isOwner}
        invite={data.invite}
        onResetToken={handleResetToken}
      />

      <AllExpensesModal
        isOpen={isAllExpensesModalOpen}
        onClose={() => setIsAllExpensesModalOpen(false)}
        groupId={groupId}
        currency={currency}
        currentUser={data.currentUser}
        isOwner={data.isOwner}
        onEditExpense={expenseCtl.openEditExpenseModal}
        onDeleteExpense={expenseCtl.handleDeleteExpense}
      />
    </div>
  );
}
