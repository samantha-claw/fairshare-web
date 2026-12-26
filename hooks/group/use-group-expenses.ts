"use client";

import { useState, useCallback, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { isArchivedGroupRefusal } from "@/lib/group-archive";
import { useLocale, useTranslations } from "next-intl";
import { validate } from "@/lib/validate";
import { expenseSchema } from "@/lib/validations";
import { saveExpense } from "@/app/[locale]/dashboard/groups/[id]/expense-actions";
import { savedShareWeight } from "@/lib/shares-edit";
import type { ComputedSplit } from "@/app/[locale]/dashboard/groups/[id]/_components/split-selector";
import { seedSplitPercentage, storedSplitType } from "@/lib/split-plan";
import { parseAmountForCurrency } from "@/lib/amount-input";
import { formatStoredAmount } from "@/lib/money";
import type { Member, Expense, ExpenseCategory } from "@/types/group";

// #50: no "custom". The database enum is (equal, exact, percentage, shares) and the selector has
// no case for it, so "custom" was a type that could not be rendered. It survives only as a legacy
// name for an exact split, which lib/split-plan.ts already normalises; the reader below maps a
// stored "custom" to "exact" for the same reason.
export type SplitType = "equal" | "exact" | "percentage" | "shares";

/**
 * Manages the expense modal state and all expense CRUD operations.
 */
export function useGroupExpenses(
  groupId: string,
  members: Member[],
  refetch: () => void,
  currentUserId: string,
  // #299: the group's currency, because how many decimals an amount may carry is a fact about the
  // currency and not about the form. Without it this hook accepted `2000.50` in a JPY group.
  currency: string
) {
  const supabase = createClient();
  const toast = useToast();
  const t = useTranslations("toasts");
  const tc = useTranslations("confirm");
  const locale = useLocale();

  /* ── Modal state ─────────────────────────────────────── */
  const [isExpenseModalOpen, setIsExpenseModalOpen] = useState(false);
  const [expenseName, setExpenseName] = useState("");
  const [expenseAmount, setExpenseAmount] = useState("");
  const [editingExpenseId, setEditingExpenseId] = useState<string | null>(null);
  const [submittingExpense, setSubmittingExpense] = useState(false);

  /* ── Who Paid State ─────────────────────────────── */
  const [paidBy, setPaidBy] = useState<string>("");

  /* ── Category State ─────────────────────────────── */
  const [category, setCategory] = useState<ExpenseCategory | null>(null);

  /* ── Custom Splits State ─────────────────────────────── */
  const [initialSplits, setInitialSplits] = useState<ComputedSplit[]>([]);
  const [initialAmount, setInitialAmount] = useState("");
  const [splitType, setSplitType] = useState<SplitType>("equal");

  const openAddExpenseModal = useCallback(() => {
    setEditingExpenseId(null);
    setExpenseName("");
    setExpenseAmount("");
    setPaidBy(currentUserId);
    setCategory(null);
    setInitialSplits([]);
    setInitialAmount("");
    setSplitType("equal");
    setIsExpenseModalOpen(true);
  }, [currentUserId]);

  const openEditExpenseModal = useCallback(
    (exp: Expense) => {
      const rawDbSplit = exp.split_type?.toLowerCase() ?? "";
      const rawSplits = exp.expense_splits ?? [];
      const splitMemberIds = rawSplits
        .map((s) => s?.user_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0);

      const fallbackIds =
        splitMemberIds.length > 0 || rawDbSplit === "shares" ? splitMemberIds : members.map((m) => m.id);
      const evenAmount =
        fallbackIds.length > 0 ? exp.amount / fallbackIds.length : 0;

      const derivedSplits = fallbackIds.map((userId) => {
        const split = rawSplits.find((s) => s?.user_id === userId);
        const directAmount = Number(
          split?.amount ?? NaN
        );
        const amount =
          Number.isFinite(directAmount) && directAmount >= 0
            ? directAmount
            : rawDbSplit === "shares" ? NaN : evenAmount;
        // Seed from what the row stores and derive only when it stores nothing. Deriving every time
        // rounds each split on its own, so 1.00/1.00/1.00 of 3.00 comes back as 33.33/33.33/33.33 -
        // 99.99, which the write path refuses even though the stored row is exactly right.
        return {
          userId,
          amount,
          percentage: seedSplitPercentage(
            split?.percentage,
            exp.amount > 0 ? +((amount / exp.amount) * 100).toFixed(2) : 0
          ),
          shares: savedShareWeight(split?.shares),
        };
      });

      setEditingExpenseId(exp.id);
      setExpenseName(exp.name);
      setExpenseAmount(exp.amount.toString());
      setPaidBy(exp.paid_by);
      setCategory((exp.category as ExpenseCategory) ?? "other");

      // #50: one place decides what a stored value means, and it never returns "custom".
      const validSplitType: SplitType = storedSplitType(rawDbSplit);
      setSplitType(validSplitType);
      setInitialSplits(derivedSplits);
      setInitialAmount(String(exp.amount));
      setIsExpenseModalOpen(true);
    },
    [members]
  );

  const handleSaveExpense = useCallback(
    async (e: FormEvent, computedSplits: ComputedSplit[], submittedType: SplitType) => {
      e.preventDefault();
      const trimmedName = expenseName.trim();
      // #38: the whole string or nothing, so "12abc" and "1,50" are refused instead of read as 12
      // and 1. The separator may be a comma, which is what this app's Arabic users type.
      const amount = parseAmountForCurrency(expenseAmount, currency);
      if (amount === null) {
        toast.error(t("expenses.invalidAmount"));
        return;
      }

      const validation = validate(expenseSchema, {
        name: trimmedName,
        amount,
        paid_by: paidBy,
        split_type: submittedType,
        category,
        // Zero-amount rows still carry a share weight. Keep them in the server intent below.
        splits: computedSplits.filter((split) => submittedType !== "shares" || split.amount > 0).map((split) => ({
          user_id: split.userId,
          amount: split.amount,
          ...(submittedType === "percentage" ? { percentage: split.percentage } : {}),
        })),
      });

      if (!validation.success) {
        toast.error(Object.values(validation.errors)[0]);
        return;
      }

      const validatedExpense = validation.data;
      setSubmittingExpense(true);

      // The server recomputes the split from the weight each participant carries; the amount here is
      // only the form's preview, used to recognise a save that changed nothing.
      const participants = computedSplits.map((split) => ({
        userId: split.userId,
        weight: split.shares,
        amount: String(split.amount),
      }));

      try {
        const result = await saveExpense({
          groupId,
          expenseId: editingExpenseId,
          name: validatedExpense.name,
          amount: String(validatedExpense.amount),
          paidBy: validatedExpense.paid_by,
          category,
          splitType: submittedType,
          participants,
        });

        if (!result.ok) {
          console.error("Failed to save expense:", result.code, result.message);
          // #477: an archived group refuses every writer with P0256, and the database's prose is not a
          // sentence the reader should have to parse. The action carries the SQLSTATE in `sqlState`;
          // `result.code` is the generic `rpc_error` bucket and can never be `P0256`, so branching on
          // it here made this check unreachable and printed the raw message every time.
          toast.error(
            isArchivedGroupRefusal({ code: result.sqlState }) ? t("archivedReadOnly") : result.message
          );
        } else {
          setIsExpenseModalOpen(false);
          setEditingExpenseId(null);
          setExpenseName("");
          setExpenseAmount("");
          setPaidBy("");
          setCategory(null);
          setInitialSplits([]);
          refetch();
        }
      } catch (error) {
        console.error("Failed to save expense:", error);
        toast.error(t("expenses.createFailed"));
      } finally {
        setSubmittingExpense(false);
      }
    },
    [
      groupId,
      expenseName,
      expenseAmount,
      paidBy,
      category,
      // #299: the amount is read in the group's currency, so the callback must be rebuilt when that
      // changes rather than keep validating against the currency it first saw.
      currency,
      editingExpenseId,
      refetch,
      toast,
      t,
    ]
  );

  const handleDeleteExpense = useCallback(
    async (expenseId: string, name: string, amount: number) => {
      // #487: a title is free text and several rows in one group can share one, so the confirm names
      // the amount as well. It is isolated for the same reason as a handle (#497): in Arabic a bare
      // amount run lets the currency symbol land on the wrong side of the digits. The characters are
      // invisible in a diff and are the fix, not stray bytes.
      const confirmed = await toast.confirm(
        tc("deleteExpenseTitle", {
          name,
          amount: `\u2066${formatStoredAmount(amount, currency, locale)}\u2069`,
        }),
        { confirmLabel: tc("delete"), cancelLabel: tc("cancel") }
      );
      if (!confirmed) return;

      const { error: delError } = await supabase.rpc("delete_expense", {
        _expense_id: expenseId,
      });

      // #84: `delete_expense` raises P0002 when the expense (or its group) is already gone. The row is
      // gone either way, so that is the outcome the caller asked for: refresh the list rather than
      // report a failure that leaves a stale row on screen until something else reloads it. Every
      // other code is a real refusal - 42501 for a caller who is not a member or not allowed - and
      // still has to say so.
      if (delError && delError.code !== "P0002") {
        console.error("Failed to delete expense:", delError);
        toast.error(
          isArchivedGroupRefusal(delError) ? t("archivedReadOnly") : t("expenses.deleteFailed")
        );
        return;
      }
      refetch();
    },
    [supabase, refetch, toast, t, tc, currency, locale]
  );

  return {
    isExpenseModalOpen,
    setIsExpenseModalOpen,
    expenseName,
    setExpenseName,
    expenseAmount,
    setExpenseAmount,
    paidBy,
    setPaidBy,
    category,
    setCategory,
    initialSplits,
    initialAmount,
    editingExpenseId,
    submittingExpense,
    openAddExpenseModal,
    openEditExpenseModal,
    handleSaveExpense,
    handleDeleteExpense,
    splitType,
  };
}
