"use client";

import { Link } from "@/i18n/navigation";
import { useDashboard } from "@/hooks/use-dashboard";
import { OverviewWidget } from "./_components/overview-widget";
import { Receipt, HandCoins, PieChart } from "lucide-react";
import { spendingSplit } from "@/lib/spending-split";
import { hasMixedCurrencies } from "@/lib/currency-totals";
import { formatMoney, formatStoredAmount } from "@/lib/money";
import { otherCurrencyBuckets } from "@/lib/other-currency";
import { getGroupsInRange } from "@/lib/dashboard-range";
import { useState } from "react";
import { useTranslations, useLocale } from "next-intl";
import { groupBadgeLetter } from "@/lib/group-badge";

function DashboardSkeleton() {
  return (
    <div className="flex-1 flex flex-col min-w-0 overflow-hidden animate-pulse">
      <header className="h-16 flex items-center justify-between px-6 mb-8">
        <div className="h-8 w-32 rounded-lg bg-surface-2" />
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-full bg-surface-2" />
          <div className="h-10 w-24 rounded-xl bg-surface-2" />
        </div>
      </header>
      <div className="flex-1 overflow-y-auto px-6 pb-4">
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 h-full">
          <div className="xl:col-span-2 flex flex-col gap-6">
            <div className="h-80 w-full rounded-3xl bg-surface-2" />
            <div className="h-64 w-full rounded-3xl bg-surface-2" />
          </div>
          <div className="flex flex-col gap-6">
            <div className="h-48 w-full rounded-3xl bg-surface-2" />
            <div className="h-64 w-full rounded-3xl bg-surface-2" />
          </div>
        </div>
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const t = useTranslations();
  const locale = useLocale();
  const d = useDashboard();
  const [selectedRange, setSelectedRange] = useState("7");

  if (d.loading) return <DashboardSkeleton />;

  const displayedGroups = getGroupsInRange(selectedRange, d.groups);
  // #171: the label under a bar was three characters wide because the name was cut to three
  // characters in JavaScript, and the bar it sat under was 40-48px. The bar now takes its width from
  // how many there are: one or two bars get room to be named, and only a crowded strip falls back to
  // the narrow bar and an ellipsis.
  const barWidth =
    displayedGroups.length <= 2 ? "w-24 sm:w-32" : displayedGroups.length <= 4 ? "w-16 sm:w-20" : "w-10 sm:w-12";
  const maxAbsBalance = Math.max(0, ...displayedGroups.map((g) => Math.abs(g.net_balance)));
  // The same comparison the bar highlight uses, so the caption can never name a different group
  // than the one drawn as active.
  const activeGroup =
    maxAbsBalance > 0
      ? displayedGroups.find((g) => Math.abs(g.net_balance) === maxAbsBalance) ?? null
      : null;
  // #103: zero on both sides has no split to show, so the card reads as an empty state instead of
  // handing the whole of nothing to "You owe".
  // #112: the bar is a ratio of owed to owe, which is only meaningful within one currency. When the
  // totals are mixed there is no ratio to draw, so it comes out and the cards carry the per-currency
  // subtotals instead.
  const split = hasMixedCurrencies(d.balanceTotals)
    ? null
    : spendingSplit(d.balanceTotals.owedToMe[0]?.minor ?? 0, d.balanceTotals.iOwe[0]?.minor ?? 0);
  // #144: balances the server reports in a currency other than the group's cannot join the split,
  // so they are listed on their own rather than dropped.
  const otherBuckets = otherCurrencyBuckets(d.groups);
  const hasOtherBuckets = otherBuckets.length > 0;

  return (
    <div className="flex-1 bg-background">
      <div className="px-4 sm:px-6 pt-6 pb-4 border-b border-border animate-fade-up">
        <h1 className="text-xl font-bold text-text-primary">{t('dashboard.title')}</h1>
        <p className="text-sm text-text-secondary mt-0.5">{t('dashboard.subtitle')}</p>
      </div>

      <div className="px-4 sm:px-6 py-6">
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
          {/* ── LEFT COLUMN (2 spans) */}
          <div className="xl:col-span-2 flex flex-col gap-5">
            <OverviewWidget
              balanceTotals={d.balanceTotals}
              groups={d.groups}
              recentExpenses={d.recentExpenses}
            />

            {/* Financial View - Bar chart */}
            <div className="bg-surface rounded-2xl p-6 border border-border flex-1 flex flex-col relative min-h-[350px]">
              <div className="flex items-center justify-between mb-8">
                <div className="min-w-0">
                  <h2 className="text-lg font-bold text-text-primary">{t('dashboard.financialView')}</h2>
                  {/* The highlighted bar's amount lives here rather than in a bubble over the bar:
                      the strip below scrolls horizontally, and a scroll container clips on both
                      axes, so a bubble on the first or last bar was cut in half at narrow widths. */}
                  {activeGroup && (
                    // Nothing here truncates, so a narrow card wraps this line instead of cutting
                    // the end of it. That is what keeps the amount intact, which lets the line read
                    // in its natural order - the label, then the number it describes, then the group.
                    <p className="mt-1 text-xs text-text-secondary" data-testid="chart-active-balance">
                      <span className="text-text-tertiary">{t('dashboard.largestBalance')}</span>{" "}
                      {/* The currency code and its digits are one unit: without nowrap a phone-width
                          card broke "KWD" from "1,234.500", and digits alone read as an amount of
                          nothing in particular. The span has no overflow, so this cannot clip - the
                          parent still wraps and the whole amount moves to the next line together. */}
                      <span className="whitespace-nowrap font-medium text-text-primary">
                        <bdi>{formatStoredAmount(activeGroup.net_balance, activeGroup.currency, locale)}</bdi>
                      </span>{" "}
                      <span className="text-text-tertiary"><bdi>{activeGroup.group_name}</bdi></span>
                    </p>
                  )}
                </div>
                <div className="relative shrink-0">
                  <select
                    value={selectedRange}
                    onChange={(e) => setSelectedRange(e.target.value)}
                    className="appearance-none bg-surface-2 border-none rounded-xl ps-4 pe-10 py-2 text-sm font-medium text-text-secondary focus:ring-0 cursor-pointer"
                  >
                    <option value="7">{t('dashboard.last7Days')}</option>
                    <option value="30">{t('dashboard.last30Days')}</option>
                  </select>
                </div>
              </div>

              {/* #171: the selector scopes the bars, not the money. The caption names the window
                  beside the group count, so the strip reads as "these groups, used in this window"
                  while the figure at the bottom keeps its own label and stays all-time. */}
              <p className="mt-4 text-xs text-text-tertiary" data-testid="chart-range-caption">
                {displayedGroups.length > 0
                  ? t('dashboard.groups', { count: displayedGroups.length })
                  : d.groups.length > 0
                    ? // #171: the window is empty but the account is not. "No groups yet" was
                      // telling a user with two groups that they had none.
                      t('dashboard.noActivityInRange')
                    : t('dashboard.groups', { count: 0 })}
                {" · "}
                {selectedRange === "30" ? t('dashboard.last30Days') : t('dashboard.last7Days')}
              </p>

              {/* Bar Chart */}
              <div className="mt-4 flex-1 overflow-x-auto pb-2" style={{ WebkitOverflowScrolling: "touch" }}>
                <div className="flex min-w-max items-end justify-end gap-1 sm:gap-2 md:gap-3 pb-6 pe-4">
                  {displayedGroups.map((group) => {
                    const height = Math.abs(group.net_balance) > 0
                      ? Math.min(Math.abs(group.net_balance) / 100, 80) + 20
                      : 30;
                    // Same group the caption names, not "any group with the largest magnitude":
                    // with a tie the old test highlighted two bars and described one of them.
                    const isActive = activeGroup?.group_id === group.group_id;

                    return (
                      <div
                        key={group.group_id}
                        className={`relative ${barWidth} rounded-t-lg transition-all group ${
                          isActive ? "bg-text-primary" : "bg-surface-2"
                        }`}
                        style={{ height: `${height}%` }}
                      >
                        <div
                          title={group.group_name}
                          className="absolute -bottom-6 w-full truncate px-1 text-center text-xs text-text-secondary"
                        >
                          {group.group_name}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Total amount */}
              <div className="absolute bottom-6 start-6 flex flex-col">
                <div className="text-3xl font-bold leading-none tracking-tight flex items-baseline">
                  {d.balanceTotals.net.length > 1 ? (
                    /* #112: one line per currency rather than a mixed sum under a hardcoded symbol. */
                    <div className="space-y-1">
                      {d.balanceTotals.net.map((entry) => (
                        <div key={entry.currency} className="flex items-baseline gap-2">
                          <span className="text-xs font-medium uppercase text-text-secondary">
                            {entry.currency}
                          </span>
                          <span
                            className={
                              entry.minor > 0
                                ? "text-positive"
                                : entry.minor < 0
                                ? "text-negative"
                                : "text-text-primary"
                            }
                          >
                            {formatMoney(entry.minor, entry.currency, locale)}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <span
                      className={
                        (d.balanceTotals.net[0]?.minor ?? 0) > 0
                          ? "text-positive"
                          : (d.balanceTotals.net[0]?.minor ?? 0) < 0
                          ? "text-negative"
                          : "text-text-primary"
                      }
                    >
                      {formatMoney(
                        d.balanceTotals.net[0]?.minor ?? 0,
                        d.balanceTotals.net[0]?.currency ?? "USD",
                        locale
                      )}
                    </span>
                  )}
                </div>
                <span className="text-xs text-text-tertiary mt-1">{t('dashboard.netBalance')}</span>
              </div>
            </div>
          </div>

          {/* ── RIGHT COLUMN */}
          <div className="flex flex-col gap-5" style={{ animationDelay: '0.05s' }}>
            {/* Spending Breakdown - Donut chart */}
            <div className="bg-surface rounded-2xl p-6 border border-border flex flex-col">
              <div className="flex items-baseline justify-between gap-3 mb-6">
                <h2 className="text-lg font-bold text-text-primary">{t('dashboard.spendingBreakdown')}</h2>
                {/* #145: the donut is computed from every group, while the Financial view beside it is
                    filtered by the range selector. Saying which question this card answers keeps the
                    two halves of the screen from reading as one. */}
                <span className="text-xs text-text-tertiary">{t('dashboard.allGroups')}</span>
              </div>

              {split ? (
                <>
                  {/* Donut Chart */}
                  <div className="relative w-48 h-48 mx-auto my-4">
                    <svg className="w-full h-full transform -rotate-90" viewBox="0 0 36 36">
                      <circle
                        className="stroke-surface-2"
                        cx="18"
                        cy="18"
                        fill="transparent"
                        r="15.91549430918954"
                        strokeWidth="3"
                      />
                      <circle
                        className="stroke-positive"
                        cx="18"
                        cy="18"
                        fill="transparent"
                        r="15.91549430918954"
                        strokeDasharray={`${split.owedToMe} 100`}
                        strokeDashoffset="0"
                        strokeWidth="3"
                      />
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center">
                      <span className="text-3xl font-bold text-text-primary">
                        {split.owedToMe}%
                      </span>
                      <span className="text-xs text-text-secondary mt-1">{t('dashboard.ofTotal')}</span>
                    </div>
                  </div>

                  {/* Legend */}
                  <div className="flex justify-between items-end mt-auto pt-6 border-t border-border">
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center gap-1.5 text-text-secondary text-xs">
                        <HandCoins className="h-3.5 w-3.5" />
                        {t('dashboard.owedToYou')}
                      </div>
                      <span className="font-bold text-sm text-text-primary">
                        {split.owedToMe}%
                      </span>
                    </div>
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center gap-1.5 text-text-secondary text-xs">
                        <Receipt className="h-3.5 w-3.5" />
                        {t('dashboard.youOwe')}
                      </div>
                      <span className="font-bold text-sm text-text-primary">
                        {split.iOwe}%
                      </span>
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 py-10 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-2">
                    <PieChart className="h-6 w-6 text-text-tertiary" aria-hidden />
                  </div>
                  <p className="max-w-[16rem] text-sm text-text-secondary">
                    {hasOtherBuckets
                      ? t('dashboard.spendingBreakdownOtherCurrenciesOnly')
                      : t('dashboard.spendingBreakdownNone')}
                  </p>
                </div>
              )}

              {hasOtherBuckets && (
                <div className={split ? "mt-4 border-t border-border pt-4" : "mt-1"}>
                  {split && (
                    <p className="text-xs text-text-secondary">{t('dashboard.otherCurrencyExcluded')}</p>
                  )}
                  <ul className="mt-2 space-y-1">
                    {otherBuckets.map((bucket) => (
                      <li
                        key={bucket.currency}
                        className="flex items-baseline justify-between gap-3 text-sm"
                      >
                        <span className="text-text-secondary">
                          {bucket.netBalance > 0 ? t('dashboard.owedToYou') : t('dashboard.youOwe')}
                        </span>
                        <span className="font-bold text-text-primary">
                          {formatStoredAmount(Math.abs(bucket.netBalance), bucket.currency, locale)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {/* Popular Groups */}
            <div className="bg-surface rounded-2xl p-6 border border-border flex-1 flex flex-col">
              <h2 className="text-lg font-bold mb-4 text-text-primary">{t('dashboard.popularGroups')}</h2>
              <div className="flex flex-col gap-3 flex-1">
                {d.groups.slice(0, 4).map((group) => (
                  <Link
                    key={group.group_id}
                    href={`/dashboard/groups/${group.group_id}`}
                    className="flex items-center justify-between group cursor-pointer hover:bg-surface-2 p-2 -mx-2 rounded-xl transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-surface-2 flex items-center justify-center flex-shrink-0">
                        <span className="text-sm font-bold text-text-primary">
                          {groupBadgeLetter(group.group_name)}
                        </span>
                      </div>
                      <span className="font-medium text-sm group-hover:text-text-primary text-text-primary">
                        <bdi>{group.group_name}</bdi>
                      </span>
                    </div>
                    <div className="flex flex-col items-end gap-0.5">
                      <span className={`font-bold text-sm ${
                        group.net_balance > 0 ? "text-positive" :
                        group.net_balance < 0 ? "text-negative" : "text-text-secondary"
                      }`}>
                        {group.net_balance > 0 ? "+" : ""}
                        {formatStoredAmount(group.net_balance, group.currency, locale)}
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
              <Link
                href="/dashboard/groups"
                className="w-full mt-4 py-2.5 px-4 border border-border rounded-xl text-sm font-semibold text-text-primary hover:bg-surface-2 transition-colors text-center"
              >
                {t('dashboard.allGroups')}
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
