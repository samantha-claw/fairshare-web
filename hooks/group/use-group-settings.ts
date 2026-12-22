"use client";

import { useState, useCallback } from "react";
// #279: the i18n router, not next/navigation's. Both redirects in this hook ("/dashboard" after a
// delete, and after leaving a group) are locale-less paths, and next/navigation pushes them without
// the `[locale]` segment - an Arabic user who deleted a group landed on /en/dashboard. next-intl's
// router prefixes the active locale, which is the same fix #276 and #278 made in the auth and profile
// hooks.
import { useRouter } from "@/i18n/navigation";
import { createClient } from "@/lib/supabase/client";
import { formatStoredAmount } from "@/lib/money";
import { useToast } from "@/hooks/use-toast";
import { GROUP_HOLDS_MONEY_CODE, parseGroupMoneyDetail } from "@/lib/group-delete-guard";
import { useTranslations, useLocale } from "next-intl";
import type { Group, Balance } from "@/types/group";

export function useGroupSettings(
  groupId: string,
  group: Group | null,
  currentUser: string | null,
  balances: Balance[]
) {
  const router = useRouter();
  const supabase = createClient();
  const toast = useToast();
  const t = useTranslations("toasts");
  const locale = useLocale();

  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deletingGroup, setDeletingGroup] = useState(false);
  const [leavingGroup, setLeavingGroup] = useState(false);

  /* ── Delete group (owner only) ───────────────────────── */
  const handleDeleteGroup = useCallback(async () => {
    if (!group || deleteConfirmText !== group.name) {
      toast.error(t("groupSettings.nameMismatch"));
      return;
    }

    setDeletingGroup(true);
    try {
      // #240 — a delete that matches no row comes back with no error, so the affected rows are asked
      // for and an empty result is treated as a refusal. Without this the hook navigated to the
      // dashboard as though the group were gone, while the row was still there.
      const { data: deletedGroups, error: deleteError } = await supabase
        .from("groups")
        .delete()
        .eq("id", groupId)
        .eq("owner_id", currentUser!)
        .select("id");

      if (deleteError) {
        // #250 — the database refuses to delete a group that still holds money, and says which way out
        // applies with `P0252` rather than by matching prose. The counts come from `DETAIL`, so the
        // reader is told what is in the way instead of a bare failure. A refusal whose counts cannot be
        // read still gets its own sentence, because "delete failed" would read as a bug.
        if (deleteError.code === GROUP_HOLDS_MONEY_CODE) {
          const held = parseGroupMoneyDetail(deleteError.details);
          toast.error(
            held
              ? t("groupSettings.deleteBlockedByMoney", held)
              : t("groupSettings.deleteBlockedByMoneyNoCounts")
          );
          return;
        }
        toast.error(t("groupSettings.deleteFailed"));
        return;
      }

      if (!deletedGroups?.length) {
        toast.error(t("groupSettings.deleteRefused"));
        return;
      }

      router.replace("/dashboard");
    } catch (err) {
      console.error(err);
      toast.error(t("expenses.unexpectedError"));
    } finally {
      setDeletingGroup(false);
    }
  }, [
    group,
    groupId,
    currentUser,
    deleteConfirmText,
    supabase,
    router,
    t,
    toast,
  ]);

  const handleLeaveGroup = useCallback(async () => {
    if (!currentUser) return;

    const myBal = balances.find((b) => b.user_id === currentUser);
    if (myBal && myBal.net_balance !== 0) {
      const settleMsg = t("groupSettings.mustSettle");
      const amountMsg =
        myBal.net_balance > 0
          ? t("groupSettings.stillOwed", {
              amount: formatStoredAmount(myBal.net_balance, group?.currency ?? "USD", locale),
            })
          : t("groupSettings.stillOwe", {
              amount: formatStoredAmount(Math.abs(myBal.net_balance), group?.currency ?? "USD", locale),
            });
      toast.error(`${settleMsg} ${amountMsg}`);
      return;
    }

    const confirmed = await toast.confirm(
      t("groupSettings.leaveConfirmTitle"),
      {
        confirmLabel: t("groupSettings.leaveConfirmConfirm"),
        cancelLabel: t("groupSettings.leaveConfirmCancel"),
      }
    );
    if (!confirmed) return;

    setLeavingGroup(true);
    try {
      // #28: the server re-checks membership and the per-currency balance, and is the only path out of
      // the group now that the client DELETE policy on group_members is gone.
      const { error: leaveError } = await supabase.rpc("leave_group", {
        _group_id: groupId,
      });

      if (leaveError) {
        toast.error(
          leaveError.code === "23514"
            ? t("groupSettings.settleFirst")
            : leaveError.code === "42501"
              ? t("groupSettings.ownerCannotLeave")
              : t("expenses.unexpectedError")
        );
        return;
      }

      router.replace("/dashboard");
    } catch (err) {
      console.error(err);
      toast.error(t("expenses.unexpectedError"));
    } finally {
      setLeavingGroup(false);
    }
  }, [
    currentUser,
    groupId,
    group?.currency,
    balances,
    supabase,
    router,
    t,
    toast,
    locale,
  ]);

  return {
    isSettingsModalOpen,
    setIsSettingsModalOpen,
    deleteConfirmText,
    setDeleteConfirmText,
    deletingGroup,
    leavingGroup,
    handleDeleteGroup,
    handleLeaveGroup,
  };
}