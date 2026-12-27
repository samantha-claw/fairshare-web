"use client";

import { ARABIC_LATIN_DIGITS } from "@/lib/format-locale";
import { useMemo } from "react";
import { Link } from "@/i18n/navigation";
import { TrendingDown, TrendingUp, Eye, EyeOff, ArrowUpRight, ArrowDownRight, Sparkles, ArrowRight, HandCoins, PieChart as PieIcon, Plus } from "lucide-react";
import { motion } from "framer-motion";
import { useLocale, useTranslations } from "next-intl";
import { useMoneyVisibility } from "@/hooks/use-money-visibility";
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from "recharts";
import { formatStoredAmount, formatMoney, toMinorUnitsOrNull } from "@/lib/money";
import type { BalanceTotals, CurrencyMinor } from "@/lib/currency-totals";
import { CATEGORY_COLORS, CategoryIcon } from "@/components/ui/category-icon";
import { getCategoryInfo } from "@/types/group";
import type { GroupBalance, RecentExpense } from "@/types/dashboard";
import { groupBadgeLetter } from "@/lib/group-badge";
import { MONEY_AMOUNT_ATTRIBUTE } from "@/lib/money-visibility";

interface OverviewWidgetProps {
  /**
   * Balances subtotalled per currency (#112). The cards used to add every group's net_balance
   * together and label the sum with the first group's currency, which added EGP to USD for anyone
   * with groups in more than one currency.
   */
  balanceTotals: BalanceTotals;
  groups: GroupBalance[];
  recentExpenses?: RecentExpense[];
}

// ═══════════════════════════════════════════════════
//  💎 ANIMATED BALANCE CARD
// ═══════════════════════════════════════════════════
interface AnimatedBalanceCardProps {
  title: string;
  /** One entry per currency, largest first. Empty means nothing on this side. */
  amounts: CurrencyMinor[];
  /** Only used when there is nothing to show, so the empty card still reads in a real currency. */
  emptyCurrency: string;
  type: "owe" | "owed";
  isVisible: boolean;
  /** Omitted by every caller now: the widget's one control governs both cards. */
  onToggleVisibility?: () => void;
  subtitle: string;
  label: string;
}

function AnimatedBalanceCard({
  title,
  amounts,
  emptyCurrency,
  type,
  isVisible,
  onToggleVisibility,
  subtitle,
  label,
}: AnimatedBalanceCardProps) {
  const locale = useLocale();
  const t = useTranslations("overviewWidget");
  const single = amounts[0];
  const mixed = amounts.length > 1;

  const isOwe = type === "owe";

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
      data-testid={`balance-card-${type}`}
      className="rounded-2xl border border-border bg-surface p-6 relative overflow-hidden"
    >
      {/* Subtle gradient bg */}
      <div
        className={`absolute -end-12 -top-12 h-32 w-32 rounded-full blur-3xl opacity-30 ${
          isOwe ? "bg-negative" : "bg-positive"
        }`}
      />
      <div className="relative z-10">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                isOwe ? "bg-negative/10" : "bg-positive/10"
              }`}
            >
              {isOwe ? (
                <TrendingDown className="w-5 h-5 text-negative" />
              ) : (
                <TrendingUp className="w-5 h-5 text-positive" />
              )}
            </div>
            <div>
              <h2 className="text-base font-semibold text-text-primary">{title}</h2>
              <p className="text-xs text-text-secondary">{subtitle}</p>
            </div>
          </div>
          {onToggleVisibility && (
            <button
              onClick={onToggleVisibility}
              className="flex items-center justify-center w-8 h-8 rounded-full bg-surface-2 hover:bg-surface-2/80 transition-colors"
              aria-label={isVisible ? t("hideAmount") : t("showAmount")}
            >
              {isVisible ? (
                <Eye className="w-4 h-4 text-text-secondary" />
              ) : (
                <EyeOff className="w-4 h-4 text-text-secondary" />
              )}
            </button>
          )}
        </div>

        <div className="flex items-baseline gap-2 mb-2">
          {!isVisible ? (
            <span className="text-4xl font-bold tracking-tight text-text-primary">
              ••••••
            </span>
          ) : mixed ? (
            /* #112: more than one currency carries a balance, so the card states each one rather
               than adding them together and labelling the sum with whichever currency came first. */
            <div className="w-full space-y-1.5">
              {amounts.map((entry) => (
                <div
                  key={entry.currency}
                  className="flex items-baseline justify-between gap-3"
                >
                  <span className="text-xs font-medium uppercase tracking-wide text-text-secondary">
                    {entry.currency}
                  </span>
                  <span
                    {...{ [MONEY_AMOUNT_ATTRIBUTE]: "" }}
                    className={`text-2xl font-bold tracking-tight ${
                      isOwe ? "text-negative" : "text-positive"
                    }`}
                  >
                    {formatMoney(entry.minor, entry.currency, locale)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <motion.span
              {...{ [MONEY_AMOUNT_ATTRIBUTE]: "" }}
              className={`text-4xl font-bold tracking-tight ${
                isOwe ? "text-negative" : "text-positive"
              }`}
            >
              {single
                ? formatMoney(single.minor, single.currency, locale)
                : formatMoney(0, emptyCurrency, locale)}
            </motion.span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`flex items-center justify-center rounded-full p-1 ${
              isOwe ? "bg-negative/20" : "bg-positive/20"
            }`}
          >
            {isOwe ? (
              <ArrowDownRight className="w-3 h-3 text-negative" />
            ) : (
              <ArrowUpRight className="w-3 h-3 text-positive" />
            )}
          </span>
          <p className="text-sm text-text-secondary">
            <span
              className={`font-semibold ${
                isOwe ? "text-negative" : "text-positive"
              }`}
            >
              {label}
            </span>
          </p>
        </div>
      </div>
    </motion.div>
  );
}

// ═══════════════════════════════════════════════════
//  🍩 CATEGORY PIE CHART (Dashboard variant)
// ═══════════════════════════════════════════════════
function DashboardCategoryChart({
  expenses,
  currency,
}: {
  expenses: RecentExpense[];
  currency: string;
}) {
  const t = useTranslations("overviewWidget");
  const tCategory = useTranslations("categories");
  const locale = useLocale();

  // #112: the slices used to be built by adding `Number(e.amount)` across rows whatever currency each
  // row was in, and the widget labelled the result with `groups[0]`'s currency. A share of a mixed
  // donut is not a share of anything, so each category is summed in its own currency's minor units and
  // the donut draws one currency. The others are listed beside it, the way the spending card already
  // lists them (#144), rather than converted or folded into the slices.
  const perCurrency = useMemo(() => {
    const totals = new Map<string, { categories: Map<string, number>; rows: number; skipped: number }>();
    for (const expense of expenses) {
      // #406: the currency the expense was recorded in, which get_dashboard_data now sends on the row
      // itself. The group's *current* currency is the second arm only because a payload that predates
      // that field has nothing else - and it is a guess: once a group's currency moves, this arm labels
      // an older amount with a currency it was not recorded in. `code` also goes into
      // toMinorUnitsOrNull below, so that arm scales the amount by the wrong exponent too (JPY at 0,
      // KWD at 3), which is why this is a number fix and not only a label. The widget's display
      // currency is the last resort, for a payload with no group object at all.
      const code = expense.currency ?? expense.expense_group?.currency ?? currency;
      const bucket = totals.get(code) ?? { categories: new Map<string, number>(), rows: 0, skipped: 0 };
      const minor = toMinorUnitsOrNull(expense.amount, code);
      if (minor === null) {
        // A value the currency cannot hold is left out and counted, never rounded into a slice.
        bucket.skipped += 1;
      } else {
        const category = expense.category || "other";
        bucket.categories.set(category, (bucket.categories.get(category) ?? 0) + minor);
        bucket.rows += 1;
      }
      totals.set(code, bucket);
    }
    return totals;
  }, [expenses, currency]);

  // The drawn currency is the one the most rows are in, and the widget's own currency wins a tie so the
  // chart follows the group the rest of the card names. Sizes are never compared across currencies.
  const drawn = useMemo(() => {
    const entries = [...perCurrency.entries()].filter(([, bucket]) => bucket.categories.size > 0);
    if (entries.length === 0) return null;
    entries.sort(
      ([codeA, a], [codeB, b]) =>
        b.rows - a.rows ||
        (codeA === currency ? -1 : codeB === currency ? 1 : codeA.localeCompare(codeB))
    );
    const [code, bucket] = entries[0];
    const categoryData = [...bucket.categories.entries()]
      .filter(([, minor]) => minor > 0)
      .map(([category, minor]) => {
        const info = getCategoryInfo(category);
        return {
          name: category,
          label: tCategory(info.value),
          minor,
          color: CATEGORY_COLORS[category as keyof typeof CATEGORY_COLORS] || CATEGORY_COLORS.other,
        };
      })
      .sort((a, b) => b.minor - a.minor)
      .slice(0, 6);
    const totalMinor = categoryData.reduce((sum, entry) => sum + entry.minor, 0);
    const others = entries.slice(1).map(([otherCode, otherBucket]) => ({
      code: otherCode,
      totalMinor: [...otherBucket.categories.values()].reduce((sum, minor) => sum + minor, 0),
    }));
    const skipped = [...perCurrency.values()].reduce((sum, entry) => sum + entry.skipped, 0);
    return { code, categoryData, totalMinor, others, skipped };
  }, [perCurrency, currency, tCategory]);

  if (drawn === null) {
    return null;
  }

  const { code, categoryData, totalMinor, others, skipped } = drawn;

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.1 }}
      className="rounded-2xl border border-border bg-surface p-6"
    >
      <div className="flex items-center justify-between mb-4">
        <div>
          <h3 className="text-base font-semibold text-text-primary flex items-center gap-2">
            <PieIcon className="h-4 w-4 text-blue-500" />
            {t("topCategories")}
          </h3>
          <p className="text-xs text-text-secondary mt-0.5">
            {t("topCategoriesSubtitle")}
          </p>
          {/* #112: the donut draws one currency, so it says which. */}
          <p className="mt-0.5 text-xs font-medium text-text-tertiary">
            {t("categoriesIn", { currency: code })}
          </p>
        </div>
      </div>

      <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
        <div className="h-40 w-40 shrink-0">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={categoryData}
                cx="50%"
                cy="50%"
                innerRadius={45}
                outerRadius={70}
                paddingAngle={2}
                dataKey="minor"
                stroke="none"
              >
                {categoryData.map((entry, i) => (
                  <Cell
                    key={i}
                    fill={entry.color}
                    style={{ filter: "drop-shadow(0 2px 4px rgba(0,0,0,0.15))" }}
                  />
                ))}
              </Pie>
              <Tooltip
                formatter={(value) => formatMoney(Number(value) || 0, code, locale)}
              />
            </PieChart>
          </ResponsiveContainer>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-2 sm:flex-col sm:gap-y-1.5 flex-1">
          {categoryData.map((c) => {
            const pct = totalMinor > 0 ? ((c.minor / totalMinor) * 100).toFixed(0) : "0";
            return (
              <div key={c.name} className="flex items-center gap-2 text-xs">
                <div
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: c.color }}
                />
                <CategoryIcon category={c.name} className="h-3 w-3" />
                <span className="text-text-secondary truncate">{c.label}</span>
                <span className="ms-auto font-medium text-text-primary tabular-nums">
                  {pct}%
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* #112: the rows this donut is not made of, said plainly rather than folded into its slices. */}
      {(others.length > 0 || skipped > 0) && (
        <div className="mt-3 space-y-1 border-t border-border pt-3 text-xs text-text-tertiary">
          {others.length > 0 && (
            <>
              <p>{t("otherCurrenciesExcluded")}</p>
              <ul className="space-y-0.5">
                {others.map((other) => (
                  <li key={other.code} className="flex justify-between gap-3">
                    <bdi>{other.code}</bdi>
                    <span className="tabular-nums">{formatMoney(other.totalMinor, other.code, locale)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {skipped > 0 && <p>{t("skippedCategories", { count: skipped })}</p>}
        </div>
      )}
    </motion.div>
  );
}

// ═══════════════════════════════════════════════════
//  🕒 RECENT ACTIVITY LIST
// ═══════════════════════════════════════════════════
export function RecentActivityList({
  expenses,
  currency,
}: {
  expenses: RecentExpense[];
  currency: string;
}) {
  const t = useTranslations("overviewWidget");
  const locale = useLocale();

  if (expenses.length === 0) {
    return null;
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.15 }}
      className="rounded-2xl border border-border bg-surface p-6"
    >
      <div className="flex items-center justify-between mb-4">
        <div>
          <h3 className="text-base font-semibold text-text-primary flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-amber-700 dark:text-amber-300" />
            {t("recentActivity")}
          </h3>
          <p className="text-xs text-text-secondary mt-0.5">
            {t("recentActivitySubtitle")}
          </p>
        </div>
        <Link
          href="/dashboard/groups"
          className="text-xs font-medium text-text-secondary hover:text-text-primary transition-colors flex items-center gap-1"
        >
          {t("viewAll")}
          <ArrowRight className="h-3 w-3 rtl:rotate-180" />
        </Link>
      </div>

      <div className="space-y-1.5">
        {expenses.slice(0, 5).map((exp, i) => {
          const info = getCategoryInfo(exp.category);
          // #398, #406: the row's own recorded currency first. #398 got the group's currency to this
          // line at all (migration 20261217063000); #406 made the row carry its own (migration
          // 20261221200000), which is the one that stays right after a group's currency moves. The
          // group arm is now only for a payload that predates that field, and in that payload it is a
          // guess - the same wrong label #406 is about. `??` and not `||`: an empty string is a value
          // to skip past, not to coerce.
          const expCurrency = exp.currency ?? exp.expense_group?.currency ?? currency;
          const date = new Date(exp.created_at);
          const now = new Date();
          const diffMs = now.getTime() - date.getTime();
          const diffHrs = Math.floor(diffMs / (1000 * 60 * 60));
          const diffDays = Math.floor(diffHrs / 24);

          let relativeTime: string;
          if (diffHrs < 1) {
            relativeTime = t("justNow");
          } else if (diffHrs < 24) {
            relativeTime = t("hoursAgo", { hours: diffHrs });
          } else if (diffDays < 7) {
            relativeTime = t("daysAgo", { days: diffDays });
          } else {
            relativeTime = date.toLocaleDateString(
              locale === "ar" ? ARABIC_LATIN_DIGITS : "en-US",
              { month: "short", day: "numeric" }
            );
          }

          return (
            <motion.div
              key={exp.id}
              initial={{ opacity: 0, x: -8 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.05 * i }}
              className="group flex items-center gap-3 rounded-xl p-2 -mx-2 hover:bg-surface-2/50 transition-colors"
            >
              <div
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                style={{ backgroundColor: `${CATEGORY_COLORS[info.value]}15` }}
              >
                <CategoryIcon category={info.value} className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-text-primary">
                  <bdi>{exp.name}</bdi>
                </p>
                <div className="flex items-center gap-1.5 text-xs text-text-tertiary">
                  <span className="truncate max-w-[120px]">
                    {/* #660: the group's name is user-entered too. The sweep that isolated the expense
                        name one line above missed this one because the expression is a fallback rather
                        than a bare `{x.name}`, so a name starting with a bracket still put the bracket
                        at the row's far edge in Arabic. */}
                    <bdi>{exp.expense_group?.name || "—"}</bdi>
                  </span>
                  <span>·</span>
                  <span>{relativeTime}</span>
                </div>
              </div>
              <div className="text-end shrink-0">
                <p className="text-sm font-semibold tabular-nums text-text-primary">
                  {formatStoredAmount(exp.amount, expCurrency, locale)}
                </p>
              </div>
            </motion.div>
          );
        })}
      </div>
    </motion.div>
  );
}

// ═══════════════════════════════════════════════════
//  🏠 ACTIVE GROUPS ROW
// ═══════════════════════════════════════════════════
function ActiveGroupsRow({ groups }: { groups: GroupBalance[] }) {
  const t = useTranslations("overviewWidget");
  const locale = useLocale();
  const currency = groups[0]?.currency ?? "$";

  if (groups.length === 0) return null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.2 }}
      className="rounded-2xl border border-border bg-surface p-6"
    >
      <div className="flex items-center justify-between mb-4">
        <div>
          <h3 className="text-base font-semibold text-text-primary flex items-center gap-2">
            <HandCoins className="h-4 w-4 text-blue-500" />
            {t("activeGroups", { count: groups.length })}
          </h3>
          <p className="text-xs text-text-secondary mt-0.5">
            {t("groupsInteracted")}
          </p>
        </div>
        <Link
          href="/dashboard/groups"
          className="text-xs font-medium text-text-secondary hover:text-text-primary transition-colors flex items-center gap-1"
        >
          {t("viewAll")}
          <ArrowRight className="h-3 w-3 rtl:rotate-180" />
        </Link>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {groups.slice(0, 6).map((group) => {
          const isPositive = group.net_balance > 0;
          const isNegative = group.net_balance < 0;
          return (
            <Link
              key={group.group_id}
              href={`/dashboard/groups/${group.group_id}`}
              className="group flex items-center gap-3 rounded-xl border border-border bg-surface-2/30 p-3 hover:border-border-2 hover:bg-surface-2/60 transition-all"
            >
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-sm font-bold ${
                  isPositive
                    ? "bg-positive/15 text-positive"
                    : isNegative
                    ? "bg-negative/15 text-negative"
                    : "bg-surface text-text-secondary"
                }`}
              >
                {groupBadgeLetter(group.group_name)}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-text-primary">
                  <bdi>{group.group_name}</bdi>
                </p>
                <p
                  className={`text-xs font-semibold tabular-nums ${
                    isPositive
                      ? "text-positive"
                      : isNegative
                      ? "text-negative"
                      : "text-text-tertiary"
                  }`}
                >
                  {isPositive ? "+" : isNegative ? "-" : ""}
                  {formatStoredAmount(Math.abs(group.net_balance), group.currency || currency, locale)}
                </p>
              </div>
            </Link>
          );
        })}
      </div>
    </motion.div>
  );
}

// ═══════════════════════════════════════════════════
//  🏆 MAIN OVERVIEW WIDGET
// ═══════════════════════════════════════════════════
export function OverviewWidget({
  balanceTotals,
  groups,
  recentExpenses = [],
}: OverviewWidgetProps) {
  // #282 finding 2: the same value the group Overview reads, so hiding on one surface hides on both.
  const [moneyVisible, setMoneyVisible] = useMoneyVisibility();
  const t = useTranslations("overviewWidget");
  const currency = groups[0]?.currency ?? "$";

  // Empty state: no groups and no expenses
  if (groups.length === 0 && recentExpenses.length === 0) {
    return <DashboardEmptyState />;
  }

  return (
    <div className="space-y-5">
      {/* #282 finding 2: the widget's one control, and the only writer on this surface. */}
      <div className="flex justify-end">
        <button
          onClick={() => setMoneyVisible(!moneyVisible)}
          className="flex items-center gap-2 rounded-full bg-surface-2 px-3 py-1.5 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-2/80"
        >
          {moneyVisible ? <EyeOff className="w-4 h-4" aria-hidden="true" /> : <Eye className="w-4 h-4" aria-hidden="true" />}
          <span>{moneyVisible ? t("hideAmount") : t("showAmount")}</span>
        </button>
      </div>

      {/* Financial Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <AnimatedBalanceCard
          title={t("youOwe")}
          amounts={balanceTotals.iOwe}
          emptyCurrency={currency}
          type="owe"
          isVisible={moneyVisible}
          subtitle={t("outstandingDebts")}
          label={t("youOweLabel")}
        />

        <AnimatedBalanceCard
          title={t("youAreOwed")}
          amounts={balanceTotals.owedToMe}
          emptyCurrency={currency}
          type="owed"
          isVisible={moneyVisible}
          subtitle={t("pendingPayments")}
          label={t("youAreOwedLabel")}
        />
      </div>

      {/* #112: a balance that could not be read is left out of both cards, so the screen says so
          rather than presenting the remainder as the whole. */}
      {balanceTotals.skipped > 0 && (
        <p className="text-xs text-text-tertiary">
          {t("skippedBalances", { count: balanceTotals.skipped })}
        </p>
      )}

      {/* Category breakdown + Recent activity side-by-side on large screens */}
      {recentExpenses.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <DashboardCategoryChart
            expenses={recentExpenses}
            currency={currency}
          />
          <RecentActivityList
            expenses={recentExpenses}
            currency={currency}
          />
        </div>
      )}

      {/* Active groups */}
      <ActiveGroupsRow groups={groups} />
    </div>
  );
}

// ═══════════════════════════════════════════════════
//  🌅 EMPTY STATE
// ═══════════════════════════════════════════════════
function DashboardEmptyState() {
  const t = useTranslations("overviewWidget");
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
      className="rounded-2xl border border-dashed border-border bg-surface-2/30 p-10 sm:p-16"
    >
      <div className="flex flex-col items-center justify-center text-center max-w-md mx-auto">
        <motion.div
          initial={{ scale: 0.8, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ delay: 0.1, type: "spring", stiffness: 200 }}
          className="relative mb-6"
        >
          <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-500/10 to-purple-500/10">
            <Sparkles className="h-10 w-10 text-blue-500" />
          </div>
          <motion.div
            animate={{ scale: [1, 1.15, 1], opacity: [0.6, 0.9, 0.6] }}
            transition={{ duration: 2, repeat: Infinity }}
            className="absolute -top-1 -end-1 flex h-6 w-6 items-center justify-center rounded-full bg-amber-400 shadow-lg"
          >
            <span className="text-xs">✨</span>
          </motion.div>
        </motion.div>

        <h2 className="text-xl font-bold text-text-primary mb-2">
          {t("emptyStateTitle")}
        </h2>
        <p className="text-sm text-text-secondary mb-6 max-w-sm">
          {t("emptyStateSubtitle")}
        </p>

        <Link
          href="/dashboard/groups/new"
          className="inline-flex items-center gap-2 rounded-xl bg-text-primary px-5 py-2.5 text-sm font-medium text-surface transition-all hover:opacity-90 active:scale-95"
        >
          <Plus className="h-4 w-4" />
          {t("createFirstGroup")}
          <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
        </Link>
      </div>
    </motion.div>
  );
}
