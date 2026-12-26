"use client";

import { useMemo } from "react";
import { Link } from "@/i18n/navigation";
import { motion } from "framer-motion";
import { Avatar } from "@/components/ui/avatar";
import { Spinner } from "@/components/ui/spinner";
import { formatStoredAmount } from "@/lib/money";
import { formatTransfer, transferBuckets, payableAmount, type SimplifiedTransfer } from "@/lib/settle-plan";
import { useTranslations, useLocale } from "next-intl";
import {
  ArrowRight,
  CheckCircle,
  Handshake,
  AlertCircle,
} from "lucide-react";
import type { Member, Settlement } from "@/types/group";

interface SettleTabProps {
  /**
   * The server's plan, from `simplify_group_debts(group_id)` (#120): one transfer per row, in integer
   * minor units, each carrying the currency of its own bucket. The tab renders it and never recomputes
   * it, so what a user sees is what the database would settle against (#121).
   */
  transfers: SimplifiedTransfer[] | null | undefined;
  members: Member[];
  /** A member who left still has a balance, and can still appear in the plan. */
  formerMembers: Member[];
  pendingSettlements: Settlement[];
  currentUser: string | null;
  currency: string;
  processingSettlementId: string | null;
  onApprove: (id: string) => void;
  // #486: the row travels with the action so the confirm can name it.
  onReject: (settlement: Settlement) => void;
  onDelete: (settlement: Settlement) => void;
  onSettleUp: (recipientId: string, amount: number) => void;
  /** #477: an archived group's settlements stay readable and none of them may move. */
  readOnly?: boolean;
}

export function SettleTab({
  transfers,
  members,
  formerMembers,
  pendingSettlements,
  currentUser,
  currency,
  processingSettlementId,
  onApprove,
  onReject,
  onDelete,
  onSettleUp,
  readOnly = false,
}: SettleTabProps) {
  const t = useTranslations("settleTab");
  const tCommon = useTranslations("common");
  const tBalances = useTranslations("balances");
  const locale = useLocale();

  // The plan carries user ids only, so names and avatars come from the group's membership.
  const memberById = useMemo(() => {
    const map = new Map<string, { displayName: string; avatarUrl: string }>();
    for (const member of [...formerMembers, ...members]) {
      map.set(member.id, {
        displayName: member.display_name || member.username || member.full_name,
        avatarUrl: member.avatar_url,
      });
    }
    return map;
  }, [members, formerMembers]);

  return (
    <div className="space-y-6">
      {/* ⚠️ PENDING SETTLEMENTS FIRST */}
      {pendingSettlements.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-2xl border border-amber-200 dark:border-amber-900/50 bg-amber-50/50 dark:bg-amber-900/20 overflow-hidden"
        >
          {/* Header */}
          <div className="border-b border-amber-200 dark:border-amber-900/50 px-5 py-4 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 dark:bg-amber-900/50">
              <AlertCircle className="h-5 w-5 text-amber-600 dark:text-amber-400" />
            </div>
            <div>
              <h3 className="font-semibold text-amber-800 dark:text-amber-200">
                {t("pendingRequests")}
              </h3>
              <p className="text-sm text-amber-700 dark:text-amber-300">
                {pendingSettlements.length}{" "}
                {pendingSettlements.length !== 1
                  ? t("settlementsWaiting")
                  : t("settlementWaiting")}
              </p>
            </div>
          </div>

          {/* List */}
          <div className="p-4 space-y-3">
            {pendingSettlements.map((s, index) => {
              const isSender = currentUser === s.from_user;
              const isReceiver = currentUser === s.to_user;
              const isProcessing = processingSettlementId === s.id;

              return (
                <motion.div
                  key={s.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: index * 0.05 }}
                  className="rounded-xl border border-amber-200 dark:border-amber-900/50 bg-surface p-4"
                >
                  <div className="flex items-center gap-3 mb-3">
                    <Link
                      href={`/dashboard/profile/${s.from_user}`}
                      className="shrink-0"
                    >
                      <motion.div
                        whileHover={{ scale: 1.05 }}
                        transition={{
                          type: "spring",
                          stiffness: 300,
                          damping: 20,
                        }}
                      >
                        <Avatar
                          src={s.from_profile.avatar_url}
                          name={
                            s.from_profile.display_name ||
                            s.from_profile.username
                          }
                          size="md"
                        />
                      </motion.div>
                    </Link>
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <Link
                        href={`/dashboard/profile/${s.from_user}`}
                        className="font-semibold text-text-primary hover:underline truncate"
                      >
                        {isSender
                          ? tCommon("you")
                          : s.from_profile.display_name}
                      </Link>
                      <ArrowRight className="h-4 w-4 text-text-tertiary shrink-0 rtl:rotate-180" />
                      <Link
                        href={`/dashboard/profile/${s.to_user}`}
                        className="font-semibold text-text-primary hover:underline truncate"
                      >
                        {isReceiver
                          ? tCommon("you")
                          : s.to_profile.display_name}
                      </Link>
                    </div>
                    <Link
                      href={`/dashboard/profile/${s.to_user}`}
                      className="shrink-0"
                    >
                      <motion.div
                        whileHover={{ scale: 1.05 }}
                        transition={{
                          type: "spring",
                          stiffness: 300,
                          damping: 20,
                        }}
                      >
                        <Avatar
                          src={s.to_profile.avatar_url}
                          name={
                            s.to_profile.display_name ||
                            s.to_profile.username
                          }
                          size="md"
                        />
                      </motion.div>
                    </Link>
                  </div>

                  {/* Amount + Actions */}
                  <div className="flex items-center justify-between">
                    <p className="text-xl font-bold text-text-primary">
                      {formatStoredAmount(s.amount, currency, locale)}
                    </p>
                    <div className="flex items-center gap-2">
                      {isReceiver && (
                        <>
                          <button
                            onClick={() => onApprove(s.id)}
                            disabled={isProcessing || readOnly}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-positive px-4 py-2 text-sm font-medium text-surface transition-all hover:opacity-90 disabled:opacity-50"
                          >
                            {isProcessing ? (
                              <Spinner className="h-4 w-4" />
                            ) : (
                              <CheckCircle className="h-4 w-4" />
                            )}
                            {t("approve")}
                          </button>
                          <button
                            onClick={() => onReject(s)}
                            disabled={isProcessing || readOnly}
                            className="inline-flex items-center rounded-lg border border-border bg-surface px-4 py-2 text-sm font-medium text-negative transition-all hover:bg-negative/10 disabled:opacity-50"
                          >
                            {t("reject")}
                          </button>
                        </>
                      )}
                      {isSender && (
                        <>
                          <span className="text-sm text-amber-600 dark:text-amber-400">
                            {t("waitingApproval")}
                          </span>
                          <button
                            onClick={() => onDelete(s)}
                            disabled={isProcessing || readOnly}
                            className="p-2 text-text-tertiary hover:text-negative transition-colors disabled:opacity-50"
                            title={t("cancelRequest")}
                          >
                            {isProcessing ? (
                              <Spinner className="h-4 w-4" />
                            ) : (
                              <svg
                                className="h-4 w-4"
                                fill="none"
                                viewBox="0 0 24 24"
                                stroke="currentColor"
                                strokeWidth={2}
                              >
                                <path
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                                />
                              </svg>
                            )}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </div>
        </motion.div>
      )}

      {/* SIMPLIFIED DEBTS SECTION — the server's plan */}
      <div className="rounded-2xl border border-border bg-surface overflow-hidden">
        <div className="border-b border-border px-5 py-4 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-2">
            <Handshake className="h-5 w-5 text-text-primary" />
          </div>
          <div>
            <h3 className="font-semibold text-text-primary">
              {t("whoOwesWhom")}
            </h3>
            <p className="text-sm text-text-secondary">
              {t("simplifiedToMin")}
            </p>
          </div>
        </div>

        <div className="p-5">
          {transfers === undefined ? (
              <p role="status">{tCommon("loading")}</p>
            ) : transfers === null ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-6 text-center dark:border-amber-900/50 dark:bg-amber-900/20">
              <AlertCircle className="mx-auto mb-3 h-8 w-8 text-amber-600 dark:text-amber-400" />
              <p className="font-semibold text-amber-800 dark:text-amber-200">
                {t("planUnavailable")}
              </p>
            </div>
          ) : transfers.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-surface-2/50 p-8 text-center">
              <CheckCircle className="h-10 w-10 text-positive mx-auto mb-3" />
              <p className="font-semibold text-text-primary">
                {tBalances("allSettledUp")} 🎉
              </p>
              <p className="text-sm text-text-secondary mt-1">
                {tBalances("noOneOwes")}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {transferBuckets(transfers).map(([code, rows]) => (
                <section key={code} aria-label={code} className="space-y-3">
                  <h3 className="text-xs font-semibold"><bdi>{code}</bdi></h3>
                  {rows.map((transfer, i) => {
                const from = memberById.get(transfer.from_user);
                const to = memberById.get(transfer.to_user);
                const fromName = from?.displayName ?? tCommon("unknown");
                const toName = to?.displayName ?? tCommon("unknown");
                const isSender = currentUser === transfer.from_user;
                const isReceiver = currentUser === transfer.to_user;

                const payable = isSender && members.some((member) => member.id === transfer.to_user)
                  ? payableAmount(transfer, currency)
                  : null;
                return (
                  <motion.div
                    key={`${transfer.from_user}-${transfer.to_user}-${transfer.currency}-${i}`}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: i * 0.05 }}
                    className="rounded-xl border border-border bg-surface-2/50 p-4"
                  >
                    {/* From → To */}
                    <div className="flex items-center gap-3">
                      <Link
                        href={`/dashboard/profile/${transfer.from_user}`}
                        className="shrink-0"
                      >
                        <motion.div
                          whileHover={{ scale: 1.05 }}
                          transition={{
                            type: "spring",
                            stiffness: 300,
                            damping: 20,
                          }}
                        >
                          <Avatar
                            src={from?.avatarUrl}
                            name={fromName}
                            size="md"
                          />
                        </motion.div>
                      </Link>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-text-primary truncate">
                          {isSender ? tCommon("you") : fromName}
                        </p>
                        <p className="text-xs text-negative">
                          {/* #70: the row's subject decides the verb. "You" + "Owes" read as
                              "You Owes"; the overview tab already branches this way. */}
                          {isSender ? tBalances("youOwe") : tBalances("owes")}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="flex items-center gap-1.5 rounded-full bg-surface px-3 py-1">
                          <span className="text-sm font-bold text-text-primary">
                            <bdi>{formatTransfer(transfer, locale === "ar" ? "ar-EG" : locale) ?? t("planUnavailable")}</bdi>
                          </span>
                        </div>
                        <ArrowRight className="h-4 w-4 text-text-tertiary rtl:rotate-180" />
                      </div>
                      <div className="flex-1 min-w-0 text-end">
                        <p className="text-sm font-medium text-text-primary truncate">
                          {isReceiver ? tCommon("you") : toName}
                        </p>
                        <p className="text-xs text-positive">
                          {tBalances("receives")}
                        </p>
                      </div>
                      <Link
                        href={`/dashboard/profile/${transfer.to_user}`}
                        className="shrink-0"
                      >
                        <motion.div
                          whileHover={{ scale: 1.05 }}
                          transition={{
                            type: "spring",
                            stiffness: 300,
                            damping: 20,
                          }}
                        >
                          <Avatar
                            src={to?.avatarUrl}
                            name={toName}
                            size="md"
                          />
                        </motion.div>
                      </Link>
                    </div>

                    {/* Pay Button - only show if current user is the sender */}
                    {payable !== null && (
                      <div className="mt-3 pt-3 border-t border-border">
                        <button
                          onClick={() => onSettleUp(transfer.to_user, payable)}
                          disabled={readOnly}
                          className="w-full flex items-center justify-center gap-2 rounded-xl bg-text-primary px-4 py-3 text-sm font-medium text-surface transition-all hover:opacity-90 disabled:opacity-50"
                        >
                          <Handshake className="h-4 w-4" />
                          {t("pay")}{" "}
                          {isReceiver ? t("yourself") : toName}
                        </button>
                      </div>
                    )}
                  </motion.div>
                );
                  })}
                </section>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
