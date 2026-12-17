"use client";

import { useState, useCallback, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useTranslations } from "next-intl";
import { validate } from "@/lib/validate";
import { settlementSchema } from "@/lib/validations";
import { parseAmountInput } from "@/lib/amount-input";

/**
 * Manages the settle-up modal and all settlement actions
 * (initiate, approve, reject, delete).
 */
export function useGroupSettlements(
  groupId: string,
  currentUser: string | null,
  refetch: () => void
) {
  const supabase = createClient();
  const toast = useToast();
  const t = useTranslations("toasts");
  const tc = useTranslations("confirm");

  /* ── Modal state ─────────────────────────────────────── */
  const [isSettleModalOpen, setIsSettleModalOpen] = useState(false);
  const [settleReceiver, setSettleReceiver] = useState("");
  const [settleAmount, setSettleAmount] = useState("");
  const [submittingSettle, setSubmittingSettle] = useState(false);
  const [processingSettlementId, setProcessingSettlementId] = useState<
    string | null
  >(null);

  const openSettleUpModal = useCallback((recipientId?: string, amount?: number) => {
    setSettleReceiver(recipientId ?? "");
    setSettleAmount(amount != null ? String(amount) : "");
    setIsSettleModalOpen(true);
  }, []);

  const handleInitiateSettlement = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();

      // #38: same strict read as the expense form; a comma decimal is an amount, not a truncation.
      const settleValue = parseAmountInput(settleAmount);
      if (settleValue === null) {
        toast.error(t("settlements.invalidAmount"));
        return;
      }

      const validation = validate(settlementSchema, {
        to_user: settleReceiver,
        amount: settleValue,
      });
      if (!validation.success) {
        toast.error(Object.values(validation.errors)[0]);
        return;
      }

      const { to_user, amount: validatedAmount } = validation.data;

      if (!currentUser) {
        toast.error(t("expenses.sessionExpired"));
        return;
      }

      setSubmittingSettle(true);

      try {
        // #28: the server decides the sender, the status and whether the amount is owed, and writes
        // the activity_log row itself. The client no longer writes settlements or activity_log at all.
        const { error: createError } = await supabase.rpc("create_settlement", {
          _group_id: groupId,
          _to_user: to_user,
          _amount: validatedAmount,
        });

        if (createError) {
          toast.error(
            createError.code === "23514"
              ? t("settleModal.balanceChanged")
              : createError.code === "22023"
                ? t("settleModal.nothingToSettle")
                : t("settlements.createFailed")
          );
          return;
        }

        setIsSettleModalOpen(false);
        setSettleReceiver("");
        setSettleAmount("");
        // 🎉 Celebrate the settlement!
        const { fireSettlementConfetti } = await import("@/lib/confetti");
        fireSettlementConfetti();
        refetch();
      } catch (err) {
        console.error(err);
        toast.error(t("friends.unexpectedError"));
      } finally {
        setSubmittingSettle(false);
      }
    },
    [
      groupId,
      currentUser,
      settleReceiver,
      settleAmount,
      supabase,
      refetch,
      t,
      toast,
    ]
  );

  const handleApproveSettlement = useCallback(
    async (settlementId: string) => {
      if (!currentUser) return;
      setProcessingSettlementId(settlementId);
      try {
        const { error: rpcError } = await supabase.rpc(
          "respond_to_settlement",
          { p_settlement_id: settlementId, p_action: "approve" }
        );
        if (rpcError) {
          toast.error(rpcError.message);
          return;
        }
        refetch();
      } catch (err) {
        console.error(err);
      } finally {
        setProcessingSettlementId(null);
      }
    },
    [currentUser, supabase, refetch, toast]
  );

  const handleRejectSettlement = useCallback(
    async (settlementId: string) => {
      if (!currentUser) return;

      const confirmed = await toast.confirm(
        tc("rejectSettlementTitle"),
        {
          confirmLabel: tc("reject"),
          cancelLabel: tc("cancel")
        }
      );
      if (!confirmed) return;

      setProcessingSettlementId(settlementId);
      try {
        const { error: rpcError } = await supabase.rpc(
          "respond_to_settlement",
          { p_settlement_id: settlementId, p_action: "reject" }
        );
        if (rpcError) {
          toast.error(rpcError.message);
          return;
        }
        refetch();
      } catch (err) {
        console.error(err);
      } finally {
        setProcessingSettlementId(null);
      }
    },
    [currentUser, supabase, refetch, toast, tc]
  );

  const handleDeleteSettlement = useCallback(
    async (settlementId: string) => {
      if (!currentUser) return;

      const confirmed = await toast.confirm(
        tc("cancelSettlementTitle"),
        {
          confirmLabel: tc("cancelRequest"),
          cancelLabel: tc("keep")
        }
      );
      if (!confirmed) return;

      setProcessingSettlementId(settlementId);

      try {
        // #28: the RPC deletes the row and writes the settlement_deleted log entry in one statement
        // pair, so the audit trail cannot be skipped by cancelling from the client.
        const { error: cancelError } = await supabase.rpc("cancel_settlement", {
          _settlement_id: settlementId,
        });

        if (cancelError) {
          toast.error(t("settleModal.cancelFailed"));
          return;
        }

        refetch();
      } catch (err) {
        console.error(err);
      } finally {
        setProcessingSettlementId(null);
      }
    },
    [currentUser, supabase, refetch, toast, t, tc]
  );

  return {
    isSettleModalOpen,
    setIsSettleModalOpen,
    settleReceiver,
    setSettleReceiver,
    settleAmount,
    setSettleAmount,
    submittingSettle,
    processingSettlementId,
    openSettleUpModal,
    handleInitiateSettlement,
    handleApproveSettlement,
    handleRejectSettlement,
    handleDeleteSettlement,
  };
}