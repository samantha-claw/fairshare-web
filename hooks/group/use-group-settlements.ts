"use client";

import { useState, useCallback, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { isArchivedGroupRefusal } from "@/lib/group-archive";
import { useLocale, useTranslations } from "next-intl";
import { validate } from "@/lib/validate";
import { settlementSchema } from "@/lib/validations";
import { parseAmountForCurrency } from "@/lib/amount-input";
import { formatStoredAmount } from "@/lib/money";
import { parseSettlementCapDetail } from "@/lib/settlement-cap";
import type { Settlement } from "@/types/group";

/**
 * Manages the settle-up modal and all settlement actions
 * (initiate, approve, reject, delete).
 */
/**
 * The three parts of a settlement that identify one row: who pays, who is paid, and how much in the
 * group's currency.
 *
 * #486: a group with two pending settlements is ordinary, and rejecting or cancelling the wrong one
 * either marks the wrong row rejected or deletes it outright - so the confirm has to name the row
 * rather than say "this settlement".
 *
 * Each part is wrapped in U+2066 / U+2069, the control characters that `<bdi dir="ltr">` stands for in
 * JSX, because a confirm title is a plain string. Without them `@omar` renders as `omar@` in Arabic
 * and the currency symbol moves to the other side of the digits - the defect #497 fixed for a handle,
 * measured in a browser for this sentence. The characters are invisible in a diff; they are the fix,
 * not stray bytes, and removing them puts the Arabic sentence back to unreadable.
 */
function settlementConfirmValues(settlement: Settlement, currency: string, locale: string) {
  const run = (value: string) => `\u2066${value}\u2069`;
  return {
    // The markers are inline on the handle lines rather than applied by `run`, so the #594 sweep can
    // see the isolation in the source. Behind a helper it cannot: the template it scans reads
    // `@${...}` with no markers beside it, and the guard would report a handle that is in fact
    // isolated. Same bytes at runtime, visible to the reader and to the scan.
    from: `\u2066@${settlement.from_profile.username}\u2069`,
    to: `\u2066@${settlement.to_profile.username}\u2069`,
    amount: run(formatStoredAmount(settlement.amount, currency, locale)),
  };
}

export function useGroupSettlements(
  groupId: string,
  currentUser: string | null,
  refetch: () => void,
  // #299: a settlement is money in the group's currency, so the same precision rule applies as to an
  // expense. A fractional yen is not a settlement anyone can pay.
  currency: string
) {
  const supabase = createClient();
  const toast = useToast();
  const t = useTranslations("toasts");
  const tc = useTranslations("confirm");
  // The settle-modal sentences live in their own namespace, and this hook used to read them through
  // `t` (the `toasts` namespace), where they do not exist - so a failed settlement showed the user
  // "toasts.settleModal.balanceChanged" instead of the sentence. They go through `ts` now.
  const ts = useTranslations("settleModal");
  const locale = useLocale();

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
      const settleValue = parseAmountForCurrency(settleAmount, currency);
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
          // #92: the cap refusal has its own code, because it is not a balance that changed - the
          // user has instalments waiting for approval, and refreshing changes nothing. It carries
          // the numbers in DETAIL so the sentence can name them instead of asking the user to work
          // out why the same request keeps failing.
          if (createError.code === "P0092") {
            const cap = parseSettlementCapDetail(createError.details);
            if (!cap) {
              toast.error(ts("pendingCapUnknown"));
            } else if (cap.room === "0" || cap.room === "0.00" || Number(cap.room) === 0) {
              toast.error(
                ts("pendingCapNoRoom", {
                  pending: formatStoredAmount(cap.pending, cap.currency, locale),
                })
              );
            } else {
              toast.error(
                ts("pendingCap", {
                  pending: formatStoredAmount(cap.pending, cap.currency, locale),
                  room: formatStoredAmount(cap.room, cap.currency, locale),
                })
              );
            }
            return;
          }
          // #477: P0256 first - an archived group refuses the write before any balance rule applies,
          // and the two are mutually exclusive.
          toast.error(
            isArchivedGroupRefusal(createError)
              ? t("archivedReadOnly")
              : createError.code === "23514"
                ? ts("balanceChanged")
                : createError.code === "22023"
                  ? ts("nothingToSettle")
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
      // #299: the callback reads the amount in the group's currency, so a currency change has to
      // rebuild it - otherwise the form keeps validating against the currency it first saw.
      currency,
      settleReceiver,
      settleAmount,
      supabase,
      refetch,
      t,
      ts,
      toast,
      locale,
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
    async (settlement: Settlement) => {
      if (!currentUser) return;

      const confirmed = await toast.confirm(
        tc("rejectSettlementTitle", settlementConfirmValues(settlement, currency, locale)),
        {
          confirmLabel: tc("reject"),
          cancelLabel: tc("cancel")
        }
      );
      if (!confirmed) return;

      setProcessingSettlementId(settlement.id);
      try {
        const { error: rpcError } = await supabase.rpc(
          "respond_to_settlement",
          { p_settlement_id: settlement.id, p_action: "reject" }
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
    [currentUser, supabase, refetch, toast, tc, currency, locale]
  );

  const handleDeleteSettlement = useCallback(
    async (settlement: Settlement) => {
      if (!currentUser) return;

      const confirmed = await toast.confirm(
        tc("cancelSettlementTitle", settlementConfirmValues(settlement, currency, locale)),
        {
          confirmLabel: tc("cancelRequest"),
          cancelLabel: tc("keep")
        }
      );
      if (!confirmed) return;

      setProcessingSettlementId(settlement.id);

      try {
        // #28: the RPC deletes the row and writes the settlement_deleted log entry in one statement
        // pair, so the audit trail cannot be skipped by cancelling from the client.
        const { error: cancelError } = await supabase.rpc("cancel_settlement", {
          _settlement_id: settlement.id,
        });

        // #421: `cancel_settlement` raises P0253 when there is no such settlement, or when it is no
        // longer pending - already cancelled or approved, by another device or another person. The
        // request is gone either way, so refresh the list rather than report a failure that leaves a
        // row on screen for something that already happened. 23514 is a different thing: the
        // settlement exists and belongs to someone else, and it keeps its failure path, as does every
        // other code.
        if (cancelError && cancelError.code !== "P0253") {
          toast.error(
            isArchivedGroupRefusal(cancelError) ? t("archivedReadOnly") : ts("cancelFailed")
          );
          return;
        }

        refetch();
      } catch (err) {
        console.error(err);
      } finally {
        setProcessingSettlementId(null);
      }
    },
    [currentUser, supabase, refetch, toast, tc, ts, currency, locale, t]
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