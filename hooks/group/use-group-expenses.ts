"use client";

import { useState, useCallback, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useTranslations } from "next-intl";
import { validate } from "@/lib/validate";
import { expenseSchema } from "@/lib/validations";
import { saveExpense } from "@/app/[locale]/dashboard/groups/[id]/expense-actions";
import { seedSplitPercentage } from "@/lib/split-plan";
import type { Member, Expense, ExpenseCategory } from "@/types/group";

export type SplitType = "equal" | "exact" | "custom" | "percentage" | "shares";

/**
 * Manages the expense modal state and all expense CRUD operations.
 */
export function useGroupExpenses(
  groupId: string,
  members: Member[],
  refetch: () => void,
  currentUserId: string
) {
  const supabase = createClient();
  const toast = useToast();
  const t = useTranslations("toasts");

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
  const [computedSplits, setComputedSplits] = useState<any[]>([]);
  const [isValidSplit, setIsValidSplit] = useState(false);
  const [splitType, setSplitType] = useState<SplitType>("equal");

  const openAddExpenseModal = useCallback(() => {
    setEditingExpenseId(null);
    setExpenseName("");
    setExpenseAmount("");
    setPaidBy(currentUserId);
    setCategory(null);
    setComputedSplits([]);
    setIsValidSplit(false);
    setIsExpenseModalOpen(true);
  }, [currentUserId]);

  const openEditExpenseModal = useCallback(
    (exp: Expense) => {
      const rawSplits = ((exp as any).expense_splits || []) as any[];
      const splitMemberIds = rawSplits
        .map((s) => s?.user_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0);

      const fallbackIds =
        splitMemberIds.length > 0 ? splitMemberIds : members.map((m) => m.id);
      const evenAmount =
        fallbackIds.length > 0 ? exp.amount / fallbackIds.length : 0;

      const derivedSplits = fallbackIds.map((userId) => {
        const split = rawSplits.find((s) => s?.user_id === userId);
        const directAmount = Number(
          split?.amount ?? split?.split_amount ?? split?.owed_amount
        );
        const amount =
          Number.isFinite(directAmount) && directAmount > 0
            ? directAmount
            : evenAmount;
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
          shares: Number(split?.shares ?? 1),
        };
      });

      setEditingExpenseId(exp.id);
      setExpenseName(exp.name);
      setExpenseAmount(exp.amount.toString());
      setPaidBy(exp.paid_by);
      setCategory((exp.category as ExpenseCategory) ?? "other");

      const rawDbSplit = ((exp as any).split_type as string)?.toLowerCase();
      const validSplitType = [
        "equal",
        "exact",
        "custom",
        "percentage",
        "shares",
      ].includes(rawDbSplit)
        ? (rawDbSplit as SplitType)
        : "equal";
      setSplitType(validSplitType);
      setComputedSplits(derivedSplits);
      setIsValidSplit(derivedSplits.length > 0);
      setIsExpenseModalOpen(true);
    },
    [members]
  );

  const handleSaveExpense = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      const trimmedName = expenseName.trim();
      const amount = parseFloat(expenseAmount);

      const validation = validate(expenseSchema, {
        name: trimmedName,
        amount,
        paid_by: paidBy,
        split_type: splitType,
        category,
        splits: computedSplits.map((split) => ({
          user_id: split.userId,
          amount: split.amount,
          ...(splitType === "percentage" ? { percentage: split.percentage } : {}),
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
        amount: split.amount,
      }));

      try {
        const result = await saveExpense({
          groupId,
          expenseId: editingExpenseId,
          name: validatedExpense.name,
          amount: String(validatedExpense.amount),
          paidBy: validatedExpense.paid_by,
          category,
          splitType,
          participants,
        });

        if (!result.ok) {
          console.error("Failed to save expense:", result.code, result.message);
          toast.error(result.message);
        } else {
          setIsExpenseModalOpen(false);
          setEditingExpenseId(null);
          setExpenseName("");
          setExpenseAmount("");
          setPaidBy("");
          setCategory(null);
          setComputedSplits([]);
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
      computedSplits,
      splitType,
      editingExpenseId,
      supabase,
      refetch,
      toast,
    ]
  );

  const handleDeleteExpense = useCallback(
    async (expenseId: string, name: string) => {
      const confirmed = await toast.confirm(
        `Delete "${name}"? This will recalculate all balances.`,
        { confirmLabel: "Delete", cancelLabel: "Cancel" }
      );
      if (!confirmed) return;

      const { error: delError } = await supabase.rpc("delete_expense", {
        _expense_id: expenseId,
      });

      if (delError) {
        console.error("Failed to delete expense:", delError);
        toast.error(t("expenses.deleteFailed"));
      } else {
        refetch();
      }
    },
    [supabase, refetch, toast]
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
    computedSplits,
    setComputedSplits,
    isValidSplit,
    setIsValidSplit,
    editingExpenseId,
    submittingExpense,
    openAddExpenseModal,
    openEditExpenseModal,
    handleSaveExpense,
    handleDeleteExpense,
    splitType,
    setSplitType,
  };
}
