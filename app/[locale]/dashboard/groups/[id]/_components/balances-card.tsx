"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { useState, useMemo } from "react";
import { Link } from "@/i18n/navigation";
import { Avatar } from "@/components/ui/avatar";
import { bucketByCurrency, formatBalanceAmount } from "@/lib/currency-balances";
import { formatCurrency } from "@/lib/utils";
import type { Balance, CurrencyBalance } from "@/types/group";
import { simplifyDebts } from "@/lib/debt-simplifier";
import { ArrowDown, TrendingDown, TrendingUp } from "lucide-react";
import { useTranslations, useLocale } from "next-intl";

// ==========================================
// 🧩 TYPES
// ==========================================
interface BalancesCardProps {
  balances: CurrencyBalance[];
  legacyBalances: Balance[];
  currency: string;
  currentUserId: string | null;
}

// ==========================================
// 🎨 UI RENDER
// ==========================================
export function BalancesCard({
  balances,
  legacyBalances,
  currency,
  currentUserId,
}: BalancesCardProps) {
  const t = useTranslations("balances");
  const locale = useLocale();
  const [view, setView] = useState<"settlements" | "net">("settlements");

  const simplifiedDebts = useMemo(() => {
    const mappedBalances = legacyBalances.map((b) => ({
      userId: b.user_id,
      displayName: b.display_name,
      avatarUrl: b.avatar_url,
      amount: b.net_balance,
    }));
    return simplifyDebts(mappedBalances);
  }, [legacyBalances]);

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
        {/* 🧠 SETTLEMENTS VIEW: Simplified Debts     */}
        {/* ========================================= */}
        {view === "settlements" && (
          <div className="space-y-3">
            {simplifiedDebts.length === 0 ? (
              <div className="rounded-xl border border-dashed border-emerald-200 bg-emerald-50/60 px-4 py-8 text-center">
                <p className="text-sm font-bold text-emerald-600">
                  {t("allSettledUp")}
                </p>
                <p className="mt-1 text-xs font-medium text-text-secondary">
                  {t("noOneOwes")}
                </p>
              </div>
            ) : (
              simplifiedDebts.map((debt, i) => (
                <div
                  key={i}
                  className="rounded-xl border border-border bg-surface-2/50 shadow-sm"
                >
                  {/* ── Stacked layout: From → Amount → To ── */}
                  <div className="flex flex-col items-stretch">
                    {/* FROM person */}
                    <div className="flex items-center gap-3 px-4 pt-4 pb-2">
                      <Link
                        href={`/dashboard/profile/${debt.from.userId}`}
                        className="shrink-0"
                      >
                        <Avatar
                          src={debt.from.avatarUrl}
                          name={debt.from.displayName}
                          size="sm"
                        />
                      </Link>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-text-primary">
                          {debt.from.displayName}
                        </p>
                        <p className="text-[11px] font-medium text-red-500">
                          {t("owes")}
                        </p>
                      </div>
                    </div>

                    {/* AMOUNT badge + arrow */}
                    <div className="flex items-center justify-center gap-2 py-1">
                      <div className="h-px flex-1 bg-gradient-to-r from-transparent via-border-light dark:via-border-dark to-transparent" />
                      <div className="flex items-center gap-1.5 rounded-full bg-orange-100 px-3 py-1 text-sm font-black text-orange-700 ring-1 ring-inset ring-orange-200">
                        {formatCurrency(debt.amount, currency, locale)}
                        <ArrowDown className="h-3.5 w-3.5" />
                      </div>
                      <div className="h-px flex-1 bg-gradient-to-r from-transparent via-border-light dark:via-border-dark to-transparent" />
                    </div>

                    {/* TO person */}
                    <div className="flex items-center gap-3 px-4 pb-4 pt-2">
                      <Link
                        href={`/dashboard/profile/${debt.to.userId}`}
                        className="shrink-0"
                      >
                        <Avatar
                          src={debt.to.avatarUrl}
                          name={debt.to.displayName}
                          size="sm"
                        />
                      </Link>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-text-primary">
                          {debt.to.displayName}
                        </p>
                        <p className="text-[11px] font-medium text-emerald-600">
                          {t("receives")}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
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
                    <ul className="divide-y divide-border-light dark:divide-border-dark">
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
                          {bal.display_name}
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
                                isPositive ? "text-emerald-600" : "text-red-600"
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
                                  ? "text-emerald-500"
                                  : "text-red-400"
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
