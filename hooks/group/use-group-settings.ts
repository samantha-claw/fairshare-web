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
import { isArchivedGroupRefusal } from "@/lib/group-archive";
import {
  GROUP_HOLDS_MONEY_CODE,
  GROUP_SETTLED_MONEY_CODE,
  parseGroupMoneyDetail,
  parseGroupSettledDetail,
} from "@/lib/group-delete-guard";
import { useArchiveGroup } from "@/hooks/group/use-group-archive";
import { useTranslations, useLocale } from "next-intl";
import type { Group, Balance } from "@/types/group";

/**
 * #478 — `transfer_group_ownership`'s refusals, as the app reads them.
 *
 * The function raises five named refusals (20261212320000_transfer_group_ownership.sql) but only two
 * SQLSTATEs: `NO_SUCH_GROUP` and `NOT_GROUP_OWNER` are both `42501`, and the three
 * `CANNOT_TRANSFER_*` refusals are all `23514`. So unlike the delete guard (#250, one code, `P0252`),
 * the code cannot tell these apart - the raised message carries the name, and this maps on that.
 *
 * Longest token first, so a longer name is never read as a shorter one it contains. An unrecognised
 * refusal gets the generic sentence rather than a blank or a raw token on screen.
 */
const TRANSFER_REFUSALS: Array<[token: string, key: string]> = [
  ["NO_SUCH_GROUP", "transferNoSuchGroup"],
  ["NOT_GROUP_OWNER", "transferNotOwner"],
  ["CANNOT_TRANSFER_TO_SELF", "transferToSelf"],
  ["CANNOT_TRANSFER_TO_DELETED_ACCOUNT", "transferToDeletedAccount"],
  ["CANNOT_TRANSFER_TO_NON_MEMBER", "transferToNonMember"],
];

/**
 * The table, longest token first, sorted here rather than typed in order.
 *
 * The match below is a substring test, so a token that contains another has to win: if a future
 * refusal were named `CANNOT_TRANSFER_TO_SELF_AND_OTHERS`, `CANNOT_TRANSFER_TO_SELF` would match it
 * first and report the wrong sentence. Where the shorter token happens to sit in the literal above is
 * not a guarantee anybody can review, so the order is derived from the lengths and a test pins that.
 */
const TRANSFER_REFUSALS_LONGEST_FIRST = [...TRANSFER_REFUSALS].sort(([a], [b]) => b.length - a.length);

/** The refusal names the mapping knows. Exported so a test can compare them with the migration. */
export const TRANSFER_REFUSAL_TOKENS = TRANSFER_REFUSALS.map(([token]) => token);

/**
 * The same names in the order they are tried. Exported so a test can assert the order is derived and
 * not typed: among today's five no name contains another, so nothing observable depends on the order
 * yet, and that is exactly why the guarantee needs an assertion rather than a comment.
 */
export const TRANSFER_REFUSAL_TOKENS_LONGEST_FIRST = TRANSFER_REFUSALS_LONGEST_FIRST.map(
  ([token]) => token
);

/** The `groupSettings` key for a transfer refusal. Exported so the mapping is testable on its own. */
export function transferRefusalKey(message: string | null | undefined): string {
  if (!message) return "transferFailed";
  const match = TRANSFER_REFUSALS_LONGEST_FIRST.find(([token]) => message.includes(token));
  return match ? match[1] : "transferFailed";
}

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
  // #480 — the leave refusal's two sentences live under `groupSettings`, where the settings modal
  // also reads `settleFirst` for the notice it shows while Leave is disabled. Asking for them through
  // the `toasts` translator resolved to `toasts.groupSettings.settleFirst`, which does not exist, and
  // with no `getMessageFallback` anywhere the user was shown the key path at the moment the server
  // refused the leave. A translator scoped to `groupSettings` reads the one sentence both screens
  // already share, so the copy cannot drift apart and nothing is duplicated into a second namespace.
  const tSettings = useTranslations("groupSettings");
  const locale = useLocale();
  // #477: archiving is the only route out of a group that holds settled money, so the owner's
  // archive action is owned here beside delete and leave rather than in the modal.
  const { archiveGroup, archiving, archiveError } = useArchiveGroup(groupId);

  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deletingGroup, setDeletingGroup] = useState(false);
  const [leavingGroup, setLeavingGroup] = useState(false);
  // #473: every outcome of a delete attempt is shown inline beside the Danger Zone control, and the
  // delete flow no longer toasts. The E2E pass read the modal as silent after a P0252 refusal; a sentence
  // that stays where the action was taken cannot be missed the way a transient toast can, and having one
  // place report the outcome keeps the toast from saying it twice.
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // #485 - the leave refusal was a toast, which disappears while the person is still reading it and
  // leaves the control that produced it looking as though nothing happened. It is held here and shown
  // beside the Leave button instead, the way #473 moved the delete refusal out of a toast.
  const [leaveError, setLeaveError] = useState<string | null>(null);
  // #478 — the transfer refusal, held the same way and for the same reason: it is a reason to read
  // beside the control that was refused, not a toast that disappears mid-sentence. Part 2 puts the
  // control on screen; until it does, nothing calls the action below.
  const [transferError, setTransferError] = useState<string | null>(null);
  const [transferring, setTransferring] = useState(false);

  /* ── Delete group (owner only) ───────────────────────── */
  const handleDeleteGroup = useCallback(async () => {
    if (!group || deleteConfirmText !== group.name) {
      toast.error(t("groupSettings.nameMismatch"));
      return;
    }

    setDeletingGroup(true);
    setDeleteError(null);
    try {
      // #240 — a delete that matches no row comes back with no error, so the affected rows are asked
      // for and an empty result is treated as a refusal. Without this the hook navigated to the
      // dashboard as though the group were gone, while the row was still there.
      const { data: deletedGroups, error: deleteFailure } = await supabase
        .from("groups")
        .delete()
        .eq("id", groupId)
        .eq("owner_id", currentUser!)
        .select("id");

      if (deleteFailure) {
        // #477: a group holding a settlement that was completed or rejected can never be deleted -
        // the sender can no longer cancel it and no policy allows removing it - so the trigger answers
        // `P0254` and the way out is archiving, not emptying. It is checked before `P0252` because the
        // two are different dead ends with different routes, and one sentence for both would hide the
        // only one that works.
        if (deleteFailure.code === GROUP_SETTLED_MONEY_CODE) {
          const settled = parseGroupSettledDetail(deleteFailure.details);
          setDeleteError(
            settled
              ? t("groupSettings.deleteBlockedBySettled", { settled: settled.settledSettlements })
              : t("groupSettings.deleteBlockedBySettledNoCounts")
          );
          return;
        }
        // #250 — the database refuses to delete a group that still holds money, and says which way out
        // applies with `P0252` rather than by matching prose. The counts come from `DETAIL`, so the
        // reader is told what is in the way instead of a bare failure. A refusal whose counts cannot be
        // read still gets its own sentence, because "delete failed" would read as a bug.
        if (deleteFailure.code === GROUP_HOLDS_MONEY_CODE) {
          const held = parseGroupMoneyDetail(deleteFailure.details);
          // #473: this one is inline only. It is not a transient failure the user can ignore: the group
          // stays, and the sentence says what has to happen first, so it belongs beside the control that
          // was refused rather than in a toast that disappears before it can be acted on.
          setDeleteError(
            held
              ? t("groupSettings.deleteBlockedByMoney", held)
              : t("groupSettings.deleteBlockedByMoneyNoCounts")
          );
          return;
        }
        setDeleteError(t("groupSettings.deleteFailed"));
        return;
      }

      if (!deletedGroups?.length) {
        setDeleteError(t("groupSettings.deleteRefused"));
        return;
      }

      router.replace("/dashboard");
    } catch (err) {
      console.error(err);
      setDeleteError(tSettings("unexpectedError"));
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
    tSettings,
    toast,
  ]);

  const handleLeaveGroup = useCallback(async () => {
    if (!currentUser) return;
    setLeaveError(null);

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
      setLeaveError(`${settleMsg} ${amountMsg}`);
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
      const { error: leaveFailure } = await supabase.rpc("leave_group", {
        _group_id: groupId,
      });

      if (leaveFailure) {
        // #485 - a refusal is a reason to read, not a notification to catch: 23514 and 42501 are the two
        // the server sends on purpose, so they sit beside the button. Anything else is unexpected and
        // keeps the toast. Named `leaveFailure` rather than `leaveError` so it does not shadow the
        // state that carries the sentence to the screen.
        if (leaveFailure.code === "23514" || leaveFailure.code === "42501") {
          setLeaveError(
            leaveFailure.code === "23514" ? tSettings("settleFirst") : tSettings("ownerCannotLeave")
          );
        } else {
          toast.error(tSettings("unexpectedError"));
        }
        return;
      }

      router.replace("/dashboard");
    } catch (err) {
      console.error(err);
      toast.error(tSettings("unexpectedError"));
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
    tSettings,
    toast,
    locale,
  ]);

  /* ── Transfer ownership (owner only, #478 part 1) ───────────────────────── */
  const handleTransferOwnership = useCallback(
    async (newOwnerId: string) => {
      setTransferError(null);
      setTransferring(true);
      try {
        // #478 — the function is one transaction: any error means ownership did not change, so the
        // refusal is the whole outcome and there is no intermediate state to reconcile.
        const { data, error: transferFailure } = await supabase.rpc("transfer_group_ownership", {
          p_group_id: groupId,
          p_new_owner_id: newOwnerId,
        });

        if (transferFailure) {
          // #477: transfer_group_ownership calls assert_group_active, so an archived group refuses it
          // with P0256 before any ownership rule is reached.
          setTransferError(
            isArchivedGroupRefusal(transferFailure)
              ? tSettings("archivedReadOnly")
              : tSettings(transferRefusalKey(transferFailure.message))
          );
          return null;
        }

        // The function returns the new owner's row, so the caller can name them without a second read.
        const row = Array.isArray(data) ? data[0] : data;
        return (row ?? null) as {
          group_id: string;
          new_owner_id: string;
          new_owner_username: string;
          new_owner_display_name: string | null;
        } | null;
      } catch (err) {
        console.error(err);
        setTransferError(tSettings("unexpectedError"));
        return null;
      } finally {
        setTransferring(false);
      }
    },
    [groupId, supabase, tSettings]
  );

  return {
    isSettingsModalOpen,
    setIsSettingsModalOpen,
    deleteConfirmText,
    setDeleteConfirmText,
    deletingGroup,
    deleteError,
    leavingGroup,
    leaveError,
    handleDeleteGroup,
    handleLeaveGroup,
    transferError,
    transferring,
    handleTransferOwnership,
    archiveGroup,
    archiving,
    archiveError,
  };
}