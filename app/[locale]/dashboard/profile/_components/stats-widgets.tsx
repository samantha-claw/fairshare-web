"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { Link } from "@/i18n/navigation";
import { useTranslations, useLocale } from "next-intl";
import { formatStoredAmount, formatMoney } from "@/lib/money";
import type { CurrencyMinor } from "@/lib/currency-totals";
import { ArrowUpRight } from "lucide-react";
import type { ProfileStats, ProfileGroup } from "@/types/profile";
import { groupBadgeLetter } from "@/lib/group-badge";

// ==========================================
// 🧩 TYPES
// ==========================================
interface StatsWidgetsProps {
  stats: ProfileStats;
  groups: ProfileGroup[];
  isOwnProfile: boolean;
}

/**
 * One money stat, as one figure or as one row per currency (#112).
 *
 * A single-currency user sees exactly the figure they saw before, including the sign the card prints
 * itself. When more than one currency carries a balance the card states each currency on its own
 * line: the profile used to add them together and format the sum with `undefined`, which read as USD.
 */
export function CurrencyAmounts({
  amounts,
  baseClass,
  sign,
}: {
  amounts: CurrencyMinor[];
  baseClass: string;
  sign: "auto" | "positive" | "negative";
}) {
  const locale = useLocale();
  const tone = (minor: number) =>
    minor > 0 ? "text-emerald-700 dark:text-emerald-400" : minor < 0 ? "text-rose-600 dark:text-rose-400" : "text-text-primary";

  if (amounts.length <= 1) {
    const single = amounts[0];
    const minor = single?.minor ?? 0;
    // A zero carries no sign. Forcing one printed "−$0.00" on the You Owe card, which reads as a
    // debt of minus nothing.
    const prefix =
      minor === 0 ? "" : sign === "positive" ? "+" : sign === "negative" ? "−" : minor > 0 ? "+" : minor < 0 ? "−" : "";
    return (
      <span className={`${baseClass} ${tone(minor)}`}>
        {prefix}
        {formatMoney(Math.abs(minor), single?.currency ?? "USD", locale)}
      </span>
    );
  }

  return (
    <div className="space-y-1">
      {amounts.map((entry) => (
        <div key={entry.currency} className={`${baseClass} ${tone(entry.minor)}`}>
          <span className="me-1.5 text-[10px] font-semibold uppercase text-text-tertiary">
            {entry.currency}
          </span>
          {entry.minor === 0
            ? ""
            : sign === "positive"
            ? "+"
            : sign === "negative"
            ? "−"
            : entry.minor > 0
            ? "+"
            : entry.minor < 0
            ? "−"
            : ""}
          {formatMoney(Math.abs(entry.minor), entry.currency, locale)}
        </div>
      ))}
    </div>
  );
}

// ==========================================
// 🎨 UI RENDER
// ==========================================
export function StatsWidgets({
  stats,
  groups,
  isOwnProfile,
}: StatsWidgetsProps) {
  const t = useTranslations("statsWidgets");
  const locale = useLocale();

  if (!isOwnProfile) return null;

  return (
    <div className="space-y-6">
      {/* #112: a balance that could not be read is left out of all three cards, so the screen says
          so rather than presenting the remainder as the whole. */}
      {stats.balanceTotals.skipped > 0 && (
        <p className="text-xs text-text-tertiary">
          {t("skippedBalances", { count: stats.balanceTotals.skipped })}
        </p>
      )}

      {/* ── Stats Cards — Pure Typography ─────────── */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {/* Net Balance */}
        <div
          data-testid="profile-stat-net"
          className={`flex flex-col items-center justify-center rounded-2xl border bg-surface px-5 py-6 text-center shadow-sm transition-all duration-300 hover:shadow-md ${
            (stats.balanceTotals.net[0]?.minor ?? 0) > 0
              ? "border-emerald-100"
              : (stats.balanceTotals.net[0]?.minor ?? 0) < 0
              ? "border-rose-100"
              : "border-border"
          }`}
        >
          <p className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
            {t("netBalance")}
          </p>
          <div className="mt-2">
            <CurrencyAmounts
              amounts={stats.balanceTotals.net}
              baseClass="font-mono text-2xl font-bold sm:text-3xl"
              sign="auto"
            />
          </div>
          <p className="mt-1.5 text-[11px] text-text-tertiary">
            {stats.balanceTotals.net.length > 1
              ? t("fromAllGroups")
              : (stats.balanceTotals.net[0]?.minor ?? 0) > 0
              ? t("youAreOwed")
              : (stats.balanceTotals.net[0]?.minor ?? 0) < 0
              ? t("youOweOverall")
              : t("allSettledUp")}
          </p>
        </div>

        {/* Owed To You */}
        <div
          data-testid="profile-stat-owed"
          className="flex flex-col items-center justify-center rounded-2xl border border-emerald-100 bg-surface px-5 py-6 text-center shadow-sm transition-all duration-300 hover:shadow-md">
          <p className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
            {t("owedToYou")}
          </p>
          <div className="mt-2">
            <CurrencyAmounts
              amounts={stats.balanceTotals.owedToMe}
              baseClass="font-mono text-2xl font-bold sm:text-3xl"
              sign="positive"
            />
          </div>
          <p className="mt-1.5 text-[11px] text-text-tertiary">
            {t("fromAllGroups")}
          </p>
        </div>

        {/* You Owe */}
        <div
          data-testid="profile-stat-owe"
          className="flex flex-col items-center justify-center rounded-2xl border border-rose-100 bg-surface px-5 py-6 text-center shadow-sm transition-all duration-300 hover:shadow-md">
          <p className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
            {t("youOwe")}
          </p>
          <div className="mt-2">
            <CurrencyAmounts
              amounts={stats.balanceTotals.iOwe}
              baseClass="font-mono text-2xl font-bold sm:text-3xl"
              sign="negative"
            />
          </div>
          <p className="mt-1.5 text-[11px] text-text-tertiary">
            {t("acrossAllGroups")}
          </p>
        </div>

        {/* Groups */}
        <div className="flex flex-col items-center justify-center rounded-2xl border border-border bg-surface px-5 py-6 text-center shadow-sm transition-all duration-300 hover:shadow-md">
          <p className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
            {t("groups")}
          </p>
          <p className="mt-2 font-mono text-2xl font-bold text-text-primary sm:text-3xl">
            {stats.totalGroups}
          </p>
          <p className="mt-1.5 text-[11px] text-text-tertiary">
            {t("activeGroups", { count: stats.totalGroups })}
          </p>
        </div>
      </div>

      {/* ── Group Balances ───────────────────────── */}
      {groups.length > 0 && (
        <div className="rounded-3xl border border-border bg-surface p-6 shadow-sm">
          <div className="mb-5 text-center">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
              {t("groupBalances")}
            </h3>
          </div>

          <div className="space-y-2">
            {groups.map((group) => (
              <Link
                key={group.group_id}
                href={`/dashboard/groups/${group.group_id}`}
                className="group flex items-center justify-between rounded-2xl border border-border bg-surface-2/50 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-border hover:bg-surface hover:shadow-md"
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 text-sm font-bold text-white shadow-sm">
                    {groupBadgeLetter(group.group_name)}
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-text-primary transition-colors group-hover:text-text-primary">
                      <bdi>{group.group_name}</bdi>
                    </p>
                    <p className="text-[11px] text-text-tertiary">
                      {group.currency}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span
                    className={`font-mono text-sm font-bold ${
                      group.net_balance > 0
                        ? "text-emerald-700 dark:text-emerald-400"
                        : group.net_balance < 0
                        ? "text-rose-600 dark:text-rose-400"
                        : "text-text-tertiary"
                    }`}
                  >
                    {group.net_balance > 0 && "+"}
                    {group.net_balance < 0 && "−"}
                    {formatStoredAmount(Math.abs(group.net_balance), group.currency, locale)}
                  </span>
                  <ArrowUpRight className="h-3.5 w-3.5 text-text-tertiary transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-indigo-400" />
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}