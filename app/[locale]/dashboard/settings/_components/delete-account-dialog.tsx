// File: app/dashboard/settings/_components/delete-account-dialog.tsx
"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "@/i18n/navigation";
import { useLocale, useTranslations } from "next-intl";
import { createClient } from "@/lib/supabase/client";
import { useToast } from "@/providers/toast-provider";
import {
  groupBlockerLines,
  isHasDebtRefusal,
  isOpenBalancesRefusal,
  parseDeletionBlockers,
  type DeletionBlocker,
} from "@/lib/deletion-blockers";
import { markAvatarLeftAfterDeletion } from "@/lib/deletion-notice";
import {
  AVATAR_BUCKET,
  isAlreadyGone,
  resolveAvatarPath,
  runDeletionFlow,
} from "@/lib/delete-account-flow";
import { Modal } from "@/components/ui/modal";
import {
  AlertTriangle,
  Trash2,
  Loader2,
  ShieldAlert,
  UserX,
  Users,
  Bell,
  Database,
} from "lucide-react";

// ── Types ───────────────────────────────────────────────
interface DeleteAccountDialogProps {
  username: string;
}

// ── Component ───────────────────────────────────────────
export function DeleteAccountDialog({ username }: DeleteAccountDialogProps) {
  const t = useTranslations();
  const locale = useLocale();
  const [isOpen, setIsOpen] = useState(false);
  // The groups the database named in its refusal, if it named any (#215).
  const [blockers, setBlockers] = useState<DeletionBlocker[]>([]);
  const [confirmationText, setConfirmationText] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);
  const router = useRouter();
  const toast = useToast();
  const abortRef = useRef(false);

  // Reset state whenever dialog opens or closes
  useEffect(() => {
    if (!isOpen) {
      setConfirmationText("");
      setIsDeleting(false);
      setBlockers([]);
    }
    abortRef.current = false;

    return () => {
      abortRef.current = true;
    };
  }, [isOpen]);

  const isConfirmed =
    confirmationText.trim().toLowerCase() === username.trim().toLowerCase();

  const handleDelete = useCallback(async () => {
    if (!isConfirmed || isDeleting) return;

    setIsDeleting(true);
    setBlockers([]);
    const supabase = createClient();

    try {
      // #226: the avatar reference is read BEFORE the deletion, inside the flow, because the deletion
      // anonymises the profile and clears it, and because a read that fails has to stop the flow before
      // anything is deleted rather than be mistaken for "there is no photo".
      const outcome = await runDeletionFlow({
        readAvatarPath: async () => {
          const { data: userData, error: userError } = await supabase.auth.getUser();
          const userId = userData?.user?.id ?? null;
          if (userError || !userId) {
            return { path: null, error: userError ?? new Error("No authenticated user") };
          }

          const { data: profile, error: profileError } = await supabase
            .from("profiles")
            .select("avatar_url")
            .eq("id", userId)
            .maybeSingle();
          if (profileError) return { path: null, error: profileError };

          return { path: resolveAvatarPath(userId, profile?.avatar_url ?? null), error: null };
        },
        deleteAccount: () => supabase.rpc("delete_my_account"),
        removeAvatar: async (path) => {
          const removal = await supabase.storage.from(AVATAR_BUCKET).remove([path]);
          if (removal.error) {
            // An object-scoped NoSuchKey means the object is already gone, not that removal failed.
            return isAlreadyGone(removal.error)
              ? { error: null, removed: true }
              : { error: removal.error, removed: false };
          }
          // An answer with no error and no list of removed objects is not evidence of a removal.
          return { error: null, removed: Array.isArray(removal.data) };
        },
      });

      if (abortRef.current) return;

      if (outcome.status === "refused") {
        const error = outcome.error as {
          code?: string | null;
          message?: string | null;
          details?: unknown;
        };
        // Open balances: the database names the groups in `details`, and the user needs them. Both the
        // identifier and the payload are required - `23514` on its own also covers the deleted-account
        // guard and ordinary constraint failures (refusal contract, #215).
        if (isOpenBalancesRefusal(error)) {
          const entries = parseDeletionBlockers(
            (error as { details?: unknown }).details
          );
          if (entries.length > 0) {
            setBlockers(entries);
            setIsDeleting(false);
            return;
          }
        } else if (isHasDebtRefusal(error)) {
          console.error("deleteAccount failed: has debt", error);
          toast.error(t("deleteAccount.errors.hasDebt"));
          setIsDeleting(false);
          return;
        }

        // Everything else says the generic thing rather than naming groups that may not be the reason:
        // a balances refusal with no usable payload, the deleted-account guard, an ordinary constraint
        // failure, or another identifier carrying a group-shaped payload. The identifier itself is
        // never shown to the user.
        console.error("deleteAccount failed", error);
        toast.error(t("deleteAccount.errors.failed"));
        setIsDeleting(false);
        return;
      }

      if (outcome.status === "not-started") {
        // The request was never sent, so this is a known failure rather than an unknown one: the
        // account is untouched and saying "we could not confirm" would imply otherwise.
        console.error("deleteAccount: stopped before the request", outcome.error);
        toast.error(t("deleteAccount.errors.failed"));
        setIsDeleting(false);
        return;
      }

      if (outcome.status === "unconfirmed") {
        // No usable answer: the request may have reached the server and committed. Neither "your
        // account is intact" nor "it was deleted" is true here, and nothing is touched.
        console.error("deleteAccount: could not confirm the deletion", outcome.error);
        toast.error(t("deleteAccount.errors.unconfirmed"));
        setIsDeleting(false);
        return;
      }

      if (outcome.status === "deleted-avatar-left") {
        // The account is gone and the picture is not, so this must never read like a clean deletion.
        // The session ends either way - an anonymised account's session is no use to anyone - and the
        // warning travels to the signed-out view, where it is still readable.
        console.error("deleteAccount: account deleted, avatar not removed", outcome.error);
        markAvatarLeftAfterDeletion();
        setIsDeleting(false);
        await supabase.auth.signOut();
        setTimeout(() => {
          if (!abortRef.current) {
            router.replace("/login");
          }
        }, 500);
        return;
      }

      // Success — sign out and redirect
      toast.success(
        t("deleteAccount.errors.success")
      );

      await supabase.auth.signOut();

      // Small delay so the toast is visible before redirect
      setTimeout(() => {
        if (!abortRef.current) {
          router.replace("/login");
        }
      }, 500);
    } catch (err) {
      if (abortRef.current) return;
      console.error("Account deletion error:", err);
      toast.error(t("deleteAccount.errors.unexpected"));
      setIsDeleting(false);
    }
  }, [isConfirmed, isDeleting, toast, router]);

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="inline-flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-5 py-2.5 text-sm font-semibold text-red-700 shadow-sm transition-all duration-200 hover:border-red-300 hover:bg-red-100 hover:shadow active:scale-[0.98]"
      >
        <Trash2 className="h-4 w-4" />
        {t("deleteAccount.button")}
      </button>

      <Modal
        isOpen={isOpen}
        onClose={() => {
          if (!isDeleting) setIsOpen(false);
        }}
        title={t("deleteAccount.modalTitle")}
        maxWidth="lg"
        position="center"
      >
        <div className="p-6 sm:p-7">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-red-100">
            <ShieldAlert className="h-7 w-7 text-red-600" />
          </div>
          <h2 className="text-center text-xl font-black text-text-primary">
            {t("deleteAccount.title")}
          </h2>
          <div className="space-y-4 pt-2">
            <p className="text-center text-sm text-text-secondary">
              {t("deleteAccount.subtitle")}
            </p>

            {/* What happens list */}
            <div className="space-y-2.5 rounded-xl border border-negative/20 bg-negative-bg p-4">
              <div className="flex items-start gap-3">
                <UserX className="mt-0.5 h-4 w-4 flex-shrink-0 text-red-500" />
                <p className="text-sm text-text-primary">
                  {t("deleteAccount.consequences.profileAnonymized")}{" "}
                  <code className="rounded bg-red-100 px-1.5 py-0.5 text-xs font-bold text-red-700">
                    {t("deleteAccount.deletedUser")}
                  </code>
                </p>
              </div>
              <div className="flex items-start gap-3">
                <Users className="mt-0.5 h-4 w-4 flex-shrink-0 text-red-500" />
                <p className="text-sm text-text-primary">
                  {t("deleteAccount.consequences.removedFromGroups")}
                </p>
              </div>
              <div className="flex items-start gap-3">
                <Bell className="mt-0.5 h-4 w-4 flex-shrink-0 text-red-500" />
                <p className="text-sm text-text-primary">
                  {t("deleteAccount.consequences.deletedFriendships")}
                </p>
              </div>
              <div className="flex items-start gap-3">
                <Database className="mt-0.5 h-4 w-4 flex-shrink-0 text-red-500" />
                <p className="text-sm text-text-primary">
                  {t("deleteAccount.consequences.preservedRecords")}
                </p>
              </div>
            </div>

            {/* Warning callout */}
            <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
              <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-600" />
              <p className="text-xs text-amber-800">
                {t("deleteAccount.warning")}
              </p>
            </div>

            {/* Groups blocking the deletion, named by the database (#215) */}
            {blockers.length > 0 && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-4">
                <p className="text-sm font-semibold text-red-800">
                  {t("deleteAccount.blockersTitle")}
                </p>
                <ul className="mt-2 space-y-1">
                  {groupBlockerLines(blockers, locale).map((line) => (
                    <li key={line.key} className="text-sm text-red-700">
                      <span className="font-medium">{line.name}</span>
                      <span className="mx-1">:</span>
                      <span>{line.amounts}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Confirmation input */}
            <div className="space-y-2 pt-1">
              <label
                htmlFor="delete-confirm-input"
                className="text-sm font-semibold text-text-primary"
              >
                {t("deleteAccount.typeUsername", { username })}
              </label>
              <input
                id="delete-confirm-input"
                type="text"
                placeholder={username}
                value={confirmationText}
                onChange={(e) => setConfirmationText(e.target.value)}
                disabled={isDeleting}
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                className="w-full rounded-xl border border-gray-300 px-3 py-2 font-mono text-sm focus:border-red-400 focus:outline-none focus:ring-2 focus:ring-red-200"
                aria-describedby="delete-confirm-hint"
              />
              <p id="delete-confirm-hint" className="text-xs text-text-secondary">
                {t("deleteAccount.confirmHint")}
              </p>
            </div>
          </div>

          <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              disabled={isDeleting}
              className="rounded-xl border border-gray-300 px-4 py-2 text-sm font-semibold text-text-primary transition-colors hover:bg-surface-2 disabled:opacity-60"
            >
              {t("common.cancel")}
            </button>
            <button
              type="button"
              disabled={!isConfirmed || isDeleting}
              onClick={handleDelete}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition-all duration-200 hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50"
            >
              {isDeleting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {t("deleteAccount.deleting")}
                </>
              ) : (
                <>
                  <Trash2 className="h-4 w-4" />
                  {t("deleteAccount.permanentlyDelete")}
                </>
              )}
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}