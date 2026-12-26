"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { useMemo, useState } from "react";
import { Link } from "@/i18n/navigation";
import { Avatar } from "@/components/ui/avatar";
import { bucketByCurrency, formatBalanceAmount } from "@/lib/currency-balances";
import { formatTransfer, transferBuckets, type SimplifiedTransfer } from "@/lib/settle-plan";
import type { CurrencyBalance, Member } from "@/types/group";
import { ArrowDown, TrendingDown, TrendingUp } from "lucide-react";
import { useTranslations, useLocale } from "next-intl";

// ==========================================
// 🧩 TYPES
// ==========================================
interface BalancesCardProps {
  balances: CurrencyBalance[];
  currentUserId: string | null;
  /** The server's settlement plan (`simplify_group_debts`), in integer minor units per currency. */
  transfers: SimplifiedTransfer[] | null | undefined;
  members: Member[];
  formerMembers: Member[];
}

// ==========================================
// 🎨 UI RENDER
// ==========================================
export function BalancesCard({
  balances,
  currentUserId,
  transfers,
  members,
  formerMembers,
}: BalancesCardProps) {
  const t = useTranslations("balances");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const [view, setView] = useState<"settlements" | "net">("settlements");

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
    <section className="overflow-hidden rounded-xl border border-border bg-surface shadow-sm">
      {/* ── Header & Tabs ── */}
      <div className="border-b border-border p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-sm font-bold text-text-primary">{t("groupBalances")}</h2>

          <div className="flex rounded-lg bg-surface-2 p-1 self-start sm:self-auto">
            <button
              onClick={() => setView("settlements")}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-all ${
                view === "settlements"
                  ? "bg-surface text-text-primary shadow-sm"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              {t("settleUp")}
            </button>
            <button
              onClick={() => setView("net")}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-all ${
                view === "net"
                  ? "bg-surface text-text-primary shadow-sm"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              {t("netBalance")}
            </button>
          </div>
        </div>
      </div>

      <div className="p-4 sm:p-5">
        {/* ========================================= */}
        {/* 🧠 SETTLEMENTS VIEW: the server's plan     */}
        {/* ========================================= */}
        {view === "settlements" && (
          <div className="space-y-3">
            {transfers === undefined ? (
              <p role="status">{tCommon("loading")}</p>
            ) : transfers === null ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-6 text-center dark:border-amber-900/50 dark:bg-amber-900/20">
                <p className="text-sm font-bold text-amber-700 dark:text-amber-300">
                  {t("planUnavailable")}
                </p>
              </div>
            ) : transfers.length === 0 ? (
              <div className="rounded-xl border border-dashed border-emerald-200 bg-emerald-50/60 px-4 py-8 text-center dark:border-emerald-500/30 dark:bg-emerald-500/10">
                <p className="text-sm font-bold text-emerald-700 dark:text-emerald-400">
                  {t("allSettledUp")}
                </p>
                <p className="mt-1 text-xs font-medium text-text-secondary">
                  {t("noOneOwes")}
                </p>
              </div>
            ) : (
              transferBuckets(transfers).map(([code, rows]) => (
                <section key={code} aria-label={code} className="space-y-3">
                  <h3 className="text-xs font-semibold"><bdi>{code}</bdi></h3>
                  {rows.map((transfer, i) => {
                const from = memberById.get(transfer.from_user);
                const to = memberById.get(transfer.to_user);
                const fromName = from?.displayName ?? tCommon("unknown");
                const toName = to?.displayName ?? tCommon("unknown");

                return (
                  <div
                    key={`${transfer.from_user}-${transfer.to_user}-${transfer.currency}-${i}`}
                    className="rounded-xl border border-border bg-surface-2/50 shadow-sm"
                  >
                    {/* ── Stacked layout: From → Amount → To ── */}
                    <div className="flex flex-col items-stretch">
                      {/* FROM person */}
                      <div className="flex items-center gap-3 px-4 pt-4 pb-2">
                        <Link
                          href={`/dashboard/profile/${transfer.from_user}`}
                          className="shrink-0"
                        >
                          <Avatar
                            src={from?.avatarUrl}
                            name={fromName}
                            size="sm"
                          />
                        </Link>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold text-text-primary">
                            {fromName}
                          </p>
                          <p className="text-[11px] font-medium text-text-danger">
                            {t("owes")}
                          </p>
                        </div>
                      </div>

                      {/* AMOUNT badge + arrow */}
                      <div className="flex items-center justify-center gap-2 py-1">
                        <div className="h-px flex-1 bg-gradient-to-r from-transparent via-border to-transparent" />
                        <div className="flex items-center gap-1.5 rounded-full bg-orange-100 px-3 py-1 text-sm font-black text-orange-700 ring-1 ring-inset ring-orange-200">
                          <bdi>{formatTransfer(transfer, locale === "ar" ? "ar-EG" : locale) ?? t("planUnavailable")}</bdi>
                          <ArrowDown className="h-3.5 w-3.5" />
                        </div>
                        <div className="h-px flex-1 bg-gradient-to-r from-transparent via-border to-transparent" />
                      </div>

                      {/* TO person */}
                      <div className="flex items-center gap-3 px-4 pb-4 pt-2">
                        <Link
                          href={`/dashboard/profile/${transfer.to_user}`}
                          className="shrink-0"
                        >
                          <Avatar
                            src={to?.avatarUrl}
                            name={toName}
                            size="sm"
                          />
                        </Link>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold text-text-primary">
                            {toName}
                          </p>
                          <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                            {t("receives")}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                );
                  })}
                </section>
              ))
            )}
          </div>
        )}

        {/* ========================================= */}
        {/* 🛡️ NET BALANCES VIEW                      */}
        {/* ========================================= */}
        {view === "net" && (
          <div>
            {balances.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border bg-surface-2/60 px-4 py-8 text-center">
                <p className="text-sm font-bold text-text-primary">
                  {t("noBalancesYet")}
                </p>
                <p className="mt-1 text-xs font-medium text-text-secondary">
                  {t("addExpensePrompt")}
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {bucketByCurrency(balances).map(([code, rows]) => (
                  <section key={code} aria-label={code}>
                    <h3 className="pb-2 text-xs font-semibold"><bdi>{code}</bdi></h3>
                    <ul className="divide-y divide-border">
                      {rows.map((bal) => {
                  const isPositive = bal.net_balance > 0;
                  const isSettled = bal.net_balance === 0;
                  const isCurrentUser = currentUserId === bal.user_id;

                  return (
                    <li
                      key={bal.user_id}
                      className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                    >
                      <Link
                        href={`/dashboard/profile/${bal.user_id}`}
                        className="flex min-w-0 flex-1 items-center gap-3 hover:opacity-80"
                      >
                        <Avatar
                          src={bal.avatar_url}
                          name={bal.display_name}
                          size="sm"
                        />
                        <span className="truncate text-sm font-semibold text-text-primary">
                          <bdi>{bal.display_name}</bdi>
                        </span>
                      </Link>

                      <div className="shrink-0 text-end">
                        {isSettled ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2.5 py-1 text-xs font-semibold text-text-tertiary">
                            {t("settled")}
                          </span>
                        ) : (
                          <div className="flex flex-col items-end">
                            <span
                              className={`inline-flex items-center gap-1 text-sm font-bold tabular-nums ${
                                // #462: the negative leg had no dark counterpart, so it was chosen for a
                                // white surface and landed on the dark one at 3.57:1. The token is the
                                // app's negative-text pair (#B91C1C / #F87171, 6.47:1 and 6.16:1) and is
                                // what the label directly under this amount already uses.
                                isPositive ? "text-emerald-700 dark:text-emerald-400" : "text-text-danger"
                              }`}
                            >
                              {isPositive ? (
                                <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
                              ) : (
                                <TrendingDown className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                              <bdi>{formatBalanceAmount(bal.net_balance, code, locale) ?? t("unavailable")}</bdi>
                            </span>
                            <span
                              className={`text-[10px] font-medium ${
                                isPositive
                                  ? "text-emerald-700 dark:text-emerald-400"
                                  : "text-text-danger"
                              }`}
                            >
                              {isPositive
                                ? isCurrentUser
                                  ? t("youAreOwed")
                                  : t("isOwed")
                                : isCurrentUser
                                  ? t("youOwe")
                                  : t("owes")}
                            </span>
                          </div>
                        )}
                      </div>
                    </li>
                  );
                      })}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
