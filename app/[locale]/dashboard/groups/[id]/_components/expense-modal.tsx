"use client";

import { useState, useEffect, useRef, useCallback, useMemo, type FormEvent } from "react";
import { buildSharesDraft } from "@/lib/shares-edit";
import { useTranslations } from "next-intl";
import { Modal } from "@/components/ui/modal";
import type { Member, ExpenseCategory } from "@/types/group";
import { EXPENSE_CATEGORIES } from "@/types/group";
import {
  SplitTypeSelector,
  type SplitType as SelectorSplitType,
  type ComputedSplit,
} from "./split-selector";
import type { SplitType } from "@/hooks/group/use-group-expenses";
import { CategoryIcon } from "@/components/ui/category-icon";

// ─── Props Interface ───
interface ExpenseModalProps {
  isOpen: boolean;
  onClose: () => void;
  editingExpenseId: string | null;
  expenseName: string;
  onExpenseNameChange: (name: string) => void;
  expenseAmount: string;
  onExpenseAmountChange: (amount: string) => void;
  members: Member[];
  submitting: boolean;
  onSubmit: (e: FormEvent, splits: ComputedSplit[], splitType: SplitType) => void;
  currency: string;
  paidBy: string;
  onPaidByChange: (val: string) => void;
  currentUserId: string;
  initialSplitType?: SelectorSplitType;
  initialSplits: ComputedSplit[];
  initialAmount: string;
  category: ExpenseCategory | null;
  onCategoryChange: (cat: ExpenseCategory) => void;
}

export function ExpenseModal({
  isOpen,
  onClose,
  editingExpenseId,
  expenseName,
  onExpenseNameChange,
  expenseAmount,
  onExpenseAmountChange,
  members,
  submitting,
  onSubmit,
  currency,
  paidBy,
  onPaidByChange,
  currentUserId,
  initialSplitType = "equal",
  initialSplits,
  initialAmount,
  category,
  onCategoryChange,
}: ExpenseModalProps) {
  const t = useTranslations("expenseModal");
  const tCommon = useTranslations("common");
  const tCategory = useTranslations("categories");

  const title = editingExpenseId ? t("editTitle") : t("addTitle");

  // ─── Split-related internal state ───
  const [splitType, setSplitType] = useState<SelectorSplitType>("equal");
  const [allocations, setAllocations] = useState<Map<string, number>>(
    new Map()
  );
  const [selectedMembers, setSelectedMembers] = useState<Set<string>>(
    new Set()
  );
  const [computedSplits, setComputedSplits] = useState<ComputedSplit[]>([]);
  const [isValidSplit, setIsValidSplit] = useState(false);

  // ─── Scroll-shadow state ───
  const scrollRef = useRef<HTMLDivElement>(null);
  const [showTopShadow, setShowTopShadow] = useState(false);
  const [showBottomShadow, setShowBottomShadow] = useState(false);

  // ─── Initialize / reset when modal opens ───
  useEffect(() => {
    if (isOpen) {
      setSplitType(initialSplitType);

      if (initialSplits.length > 0) {
        // Editing — seed from existing split data
        const newAllocations = new Map<string, number>();
        const newSelected = new Set<string>();

        initialSplits.forEach((split) => {
          newSelected.add(split.userId);

          if (initialSplitType === "percentage") {
            newAllocations.set(split.userId, split.percentage);
          } else if (initialSplitType === "shares") {
            if (split.shares !== undefined) newAllocations.set(split.userId, split.shares);
          } else {
            // "exact" or "equal"
            newAllocations.set(split.userId, split.amount);
          }
        });

        setSelectedMembers(newSelected);
        setAllocations(newAllocations);
        setComputedSplits(initialSplits);
        setIsValidSplit(true);
      } else {
        // Adding new expense — start fresh
        setSelectedMembers(new Set());
        setAllocations(new Map());
        setComputedSplits([]);
        setIsValidSplit(false);
      }
    }
  }, [isOpen, initialSplits, initialSplitType]);

  const onComputedSplitsChange = useCallback((splits: ComputedSplit[], isValid: boolean) => {
    setComputedSplits(splits);
    setIsValidSplit(isValid);
  }, []);
  const sharesDraft = useMemo(() => splitType === "shares" ? buildSharesDraft({
    currency, amount: expenseAmount, memberIds: members.map(({ id }) => id), weights: allocations,
    stored: editingExpenseId && initialSplitType === "shares" ? { amount: initialAmount, rows: initialSplits } : undefined,
  }) : undefined, [splitType, currency, expenseAmount, members, allocations, editingExpenseId, initialSplitType, initialAmount, initialSplits]);
  const valid = sharesDraft?.valid ?? isValidSplit;

  // #436 / #481 — the submit button is disabled for two reasons and said neither of them, while the
  // split block states its own reason inside the block and the category carries only a `(required)`
  // tag beside its label. Both reasons are derived from the same two conditions that disable the
  // button (`category === null` and `!valid`), so the sentence cannot drift away from what actually
  // blocks the submit, and it sits where the person is looking when the button does nothing.
  const submitHint =
    submitting || (category !== null && valid)
      ? null
      : category === null && !valid
        ? t("submitNeedsCategoryAndMember")
        : category === null
          ? t("submitNeedsCategory")
          : t("submitNeedsMember");

  // ─── Update scroll shadows ───
  const updateShadows = () => {
    const el = scrollRef.current;
    if (!el) return;
    setShowTopShadow(el.scrollTop > 2);
    setShowBottomShadow(
      el.scrollTop + el.clientHeight < el.scrollHeight - 2
    );
  };

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !isOpen) return;

    // Defer to allow DOM to paint first
    const raf = requestAnimationFrame(updateShadows);
    el.addEventListener("scroll", updateShadows, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("scroll", updateShadows);
    };
  }, [isOpen, members, splitType]);

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title}>
      {/*
        Fixed layout:
        ┌──────────────────────────┐
        │  SCROLLABLE AREA         │  flex-1 overflow-y-auto
        │  ┌────────────────────┐  │
        │  │  Header + Inputs   │  │  scrolls naturally
        │  ├────────────────────┤  │
        │  │  SplitTypeSelector │  │  scrolls naturally
        │  └────────────────────┘  │
        ├──────────────────────────┤
        │  FIXED BOTTOM (buttons)  │  shrink-0
        └──────────────────────────┘
      */}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!valid || submitting || category === null) return;
          const splits = sharesDraft ? sharesDraft.rows.map((row) => ({ ...row, percentage: 0 })) : computedSplits;
          onSubmit(event, splits, splitType);
        }}
        className="flex max-h-[85dvh] flex-col sm:max-h-[80dvh]"
      >
        {/* ═══════════════════════════════════════════════════ */}
        {/* ██  SINGLE SCROLLABLE AREA — Inputs + Selector   ██ */}
        {/* ═══════════════════════════════════════════════════ */}
        <div className="relative min-h-0 flex-1 flex flex-col">

          {/* ── Top scroll shadow ── */}
          <div
            className={`pointer-events-none absolute inset-x-0 top-0 z-10 h-4 bg-gradient-to-b from-surface to-transparent transition-opacity duration-200 ${
              showTopShadow ? "opacity-100" : "opacity-0"
            }`}
          />

          {/* ── Unified scrollable container ── */}
          <div
            ref={scrollRef}
            className="flex-1 overflow-y-auto overscroll-contain custom-scrollbar"
            style={{ WebkitOverflowScrolling: "touch", touchAction: "pan-y" }}
          >
            {/* ── Header ── */}
            <div className="px-5 pt-5 sm:px-6 sm:pt-6">
              <div className="mb-4">
                <h3 className="text-lg font-bold text-text-primary sm:text-xl">
                  {title}
                </h3>
                <p className="mt-0.5 text-sm text-text-secondary">
                  {t("splitAmongMembers")}
                </p>
              </div>

              {/* ── Description ── */}
              <div className="mb-3">
                <label htmlFor="expense-description" className="mb-1 block text-sm font-medium text-text-primary">
                  {t("description")}
                </label>
                <input
                  id="expense-description"
                  type="text"
                  required
                  placeholder={t("descriptionPlaceholder")}
                  className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  value={expenseName}
                  onChange={(e) => onExpenseNameChange(e.target.value)}
                />
              </div>

              {/* ── Amount ── */}
              <div className="mb-3">
                <label htmlFor="expense-amount" className="mb-1 block text-sm font-medium text-text-primary">
                  {t("amount")}
                </label>
                <input
                  id="expense-amount"
                  type="number"
                  required
                  step="0.01"
                  placeholder="0.00"
                  className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 font-mono text-lg text-text-primary focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  value={expenseAmount}
                  onChange={(e) => onExpenseAmountChange(e.target.value)}
                />
              </div>

              {/* ── Category ── */}
              <div className="mb-3">
                <label className="mb-1 block text-sm font-medium text-text-primary">
                  {t("category")}
                  {category === null && (
                    <span className="ml-1.5 text-xs font-normal text-negative">
                      ({t("required")})
                    </span>
                  )}
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {EXPENSE_CATEGORIES.map((cat) => (
                    <button
                      key={cat.value}
                      type="button"
                      onClick={() => onCategoryChange(cat.value)}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-all ${
                        category === cat.value
                          ? "border-border-2 bg-surface-2 text-text-primary"
                          : "border-border bg-surface text-text-secondary hover:border-border-2 hover:text-text-primary"
                      }`}
                    >
                      <CategoryIcon category={cat.value} tone="inherit" className="h-3.5 w-3.5" />
                      <span>{tCategory(cat.value)}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* ── Paid By ── */}
              <div className="mb-3">
                <label htmlFor="expense-paid-by" className="mb-1 block text-sm font-medium text-text-primary">
                  {t("paidBy")}
                </label>
                <div className="relative">
                  <select
                    id="expense-paid-by"
                    value={paidBy}
                    onChange={(e) => onPaidByChange(e.target.value)}
                    className="w-full appearance-none rounded-xl border border-border bg-surface px-3 py-2.5 pr-10 text-sm text-text-primary focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  >
                    {members.map((member) => (
                      <option key={member.id} value={member.id}>
                        {member.id === currentUserId
                          ? tCommon("you")
                          : member.display_name ||
                            member.name ||
                            member.full_name ||
                            tCommon("unknown")}
                      </option>
                    ))}
                  </select>
                  {/* Custom dropdown chevron */}
                  <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-3">
                    <svg
                      className="h-4 w-4 text-text-tertiary"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth={2}
                      stroke="currentColor"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M19.5 8.25l-7.5 7.5-7.5-7.5"
                      />
                    </svg>
                  </div>
                </div>
              </div>
            </div>

            {/* ── Divider between inputs and split selector ── */}
            <div className="mx-5 border-t border-border sm:mx-6" />

            {/* ── Split Selector ── */}
            <div className="px-5 py-4 sm:px-6">
              <label className="mb-2 block text-sm font-medium text-text-primary">
                {t("splitBetween")}
              </label>
              <SplitTypeSelector
                splitType={splitType}
                onSplitTypeChange={setSplitType}
                members={members}
                totalAmount={parseFloat(expenseAmount) || 0}
                allocations={allocations}
                onAllocationChange={(userId, value) => {
                  setAllocations((prev) => {
                    const next = new Map(prev);
                    next.set(userId, value);
                    return next;
                  });
                }}
                selectedMembers={selectedMembers}
                onSelectedMembersChange={setSelectedMembers}
                onComputedSplitsChange={onComputedSplitsChange}
                sharesDraft={sharesDraft}
                currency={currency}
              />
            </div>
          </div>

          {/* ── Bottom scroll shadow ── */}
          <div
            className={`pointer-events-none absolute inset-x-0 bottom-0 z-10 h-4 bg-gradient-to-t from-surface to-transparent transition-opacity duration-200 ${
              showBottomShadow ? "opacity-100" : "opacity-0"
            }`}
          />
        </div>

        {/* ═══════════════════════════════════════════ */}
        {/* ██  FIXED BOTTOM — Action Buttons         ██ */}
        {/* ═══════════════════════════════════════════ */}
        <div className="shrink-0 border-t border-border bg-surface-2/80 px-5 py-4 sm:px-6">
          {submitHint && (
            <p
              className="mb-2 text-center text-xs text-text-secondary"
              role="status"
              data-testid="expense-submit-hint"
            >
              {submitHint}
            </p>
          )}
          <div className="flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-xl bg-surface-2 py-3 text-sm font-medium text-text-primary transition-colors hover:bg-border active:bg-border-2"
            >
              {tCommon("cancel")}
            </button>
            <button
              type="submit"
              disabled={submitting || !valid || category === null}
              className="flex-1 rounded-xl bg-[#111111] py-3 text-sm font-medium text-white transition-colors hover:bg-[#333333] active:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#F0F0F0] dark:text-[#111111] dark:hover:bg-[#D0D0D0]"
            >
              {submitting
                ? t("saving")
                : editingExpenseId
                  ? t("saveChanges")
                  : t("addTitle")}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}