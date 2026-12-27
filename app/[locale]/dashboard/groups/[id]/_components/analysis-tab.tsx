"use client";

import { ARABIC_LATIN_DIGITS } from "@/lib/format-locale";
import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  AreaChart,
  Area,
  CartesianGrid,
} from "recharts";
import {
  BarChart3,
  TrendingUp,
  Users,
  Receipt,
  PieChart as PieIcon,
  DollarSign,
  ReceiptText,
  TrendingDown,
  Crown,
  ArrowUpRight,
} from "lucide-react";
import { formatMoney } from "@/lib/money";
import {
  averageMinor,
  readMinor,
  sumByKey,
  sumMinorAmounts,
} from "@/lib/analysis-money";
import { useLocale, useTranslations } from "next-intl";
import {
  getCategoryInfo,
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
} from "@/types/group";
import type { Expense, Balance } from "@/types/group";

// ── Time Range Types ──
type TimeRange = "24h" | "week" | "2weeks" | "month" | "all";

const TIME_RANGES: { value: TimeRange; label: string; days: number }[] = [
  { value: "24h", label: "24H", days: 1 },
  { value: "week", label: "7D", days: 7 },
  { value: "2weeks", label: "14D", days: 14 },
  { value: "month", label: "1M", days: 30 },
  { value: "all", label: "ALL_LABEL", days: -1 },
];

// ── Chart Colors ──
const CATEGORY_COLORS: Record<ExpenseCategory, string> = {
  food: "#f97316",
  transport: "#3b82f6",
  housing: "#8b5cf6",
  entertainment: "#ec4899",
  shopping: "#14b8a6",
  health: "#ef4444",
  education: "#f59e0b",
  travel: "#06b6d4",
  utilities: "#6366f1",
  other: "#6b7280",
};

const SPENDER_COLORS = [
  "#3b82f6",
  "#f97316",
  "#8b5cf6",
  "#14b8a6",
  "#ec4899",
  "#f59e0b",
  "#06b6d4",
  "#6366f1",
];

// ── Custom Tooltip ──
/**
 * What recharts hands a tooltip: the entry for the hovered point, with its own `payload` carrying the
 * row the chart was built from. Named rather than `any[]` so the two fields this reads are checked.
 */
type ChartTooltipItem = {
  name?: string;
  /** The chart's values are minor units, which is what `formatMoney` takes. */
  value?: number;
  payload?: { label?: string; name?: string };
};

function ChartTooltip({
  active,
  payload,
  currency,
  locale,
}: {
  active?: boolean;
  payload?: ChartTooltipItem[];
  currency: string;
  locale: string;
}) {
  if (!active || !payload?.length) return null;
  const item = payload[0];
  // A point with no value has nothing to say; recharts does not produce one, and showing "$0.00" for
  // a missing value would be a number the chart never had.
  if (item.value === undefined) return null;
  return (
    <div className="rounded-xl border border-border bg-surface/95 backdrop-blur-sm px-3.5 py-2.5 shadow-xl shadow-black/10">
      <p className="text-xs font-medium text-text-secondary">
        {item.payload?.label || item.payload?.name || item.name}
      </p>
      <p className="text-sm font-bold text-text-primary">
        {formatMoney(item.value, currency, locale)}
      </p>
    </div>
  );
}

/**
 * A stored amount as money, or a dash when it cannot be read exactly.
 *
 * The dash is the same choice the formatter makes for a non-finite amount: one unreadable row shows
 * as unreadable instead of taking out the list it appears in.
 */
function minorText(
  amount: number | string | null | undefined,
  currency: string,
  locale: string
): string {
  const minor = readMinor(amount, currency);
  return minor === null ? "\u2014" : formatMoney(minor, currency, locale);
}

// ── Premium Card ──
function Card({
  children,
  className = "",
  delay = 0,
}: {
  children: React.ReactNode;
  className?: string;
  delay?: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay, ease: [0.25, 0.46, 0.45, 0.94] }}
      className={`rounded-2xl border border-border/60 bg-surface p-5 shadow-sm backdrop-blur-sm transition-all duration-300 hover:border-border hover:shadow-md ${className}`}
    >
      {children}
    </motion.div>
  );
}

function CardHeader({
  icon,
  title,
  subtitle,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
}) {
  return (
    <div className="mb-4 flex items-center gap-3">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500/10 to-purple-500/10">
        {icon}
      </div>
      <div>
        <h3 className="font-semibold text-text-primary">{title}</h3>
        <p className="text-xs text-text-secondary">{subtitle}</p>
      </div>
    </div>
  );
}

// ── Stat Card ──
function StatCard({
  icon,
  label,
  value,
  subValue,
  color,
  delay = 0,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  subValue?: string;
  color: string;
  delay?: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.4, delay }}
      className="group relative overflow-hidden rounded-2xl border border-border/60 bg-surface p-4 shadow-sm backdrop-blur-sm"
    >
      {/* Background glow */}
      <div
        className="absolute -end-4 -top-4 h-20 w-20 rounded-full opacity-10 blur-xl transition-opacity duration-500 group-hover:opacity-20"
        style={{ backgroundColor: color }}
      />

      <div className="relative">
        <div
          className="mb-3 flex h-9 w-9 items-center justify-center rounded-xl"
          style={{ backgroundColor: `${color}15` }}
        >
          <span style={{ color }}>{icon}</span>
        </div>
        <p className="text-xs font-medium uppercase tracking-wider text-text-tertiary">
          {label}
        </p>
        <p className="mt-1 text-xl font-bold text-text-primary">{value}</p>
        {subValue && (
          <p className="mt-0.5 text-xs text-text-secondary">{subValue}</p>
        )}
      </div>
    </motion.div>
  );
}

// ── Time Range Filter ──
function TimeRangeFilter({
  value,
  onChange,
  ranges,
  label,
}: {
  value: TimeRange;
  onChange: (v: TimeRange) => void;
  ranges: { value: TimeRange; label: string; days: number }[];
  label: string;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      role="group"
      aria-label={label}
      className="flex items-center gap-1.5 rounded-xl border border-border/60 bg-surface-2/50 p-1 backdrop-blur-sm"
    >
      {ranges.map((range) => (
        <button
          key={range.value}
          type="button"
          aria-pressed={value === range.value}
          onClick={() => onChange(range.value)}
          className={`relative rounded-lg px-3.5 py-1.5 text-xs font-medium transition-all duration-200 ${
            value === range.value
              ? "bg-surface text-text-primary shadow-sm"
              : "text-text-tertiary hover:text-text-secondary"
          }`}
        >
          {value === range.value && (
            <motion.div
              layoutId="timeRangeActive"
              className="absolute inset-0 rounded-lg bg-surface shadow-sm"
              style={{ backgroundColor: "var(--surface)" }}
              transition={{ type: "spring", stiffness: 400, damping: 30 }}
            />
          )}
          <span className="relative z-10">{range.label}</span>
        </button>
      ))}
    </motion.div>
  );
}

// ── Props ──
interface AnalysisTabProps {
  expenses: Expense[];
  balances: Balance[];
  currency: string;
  currentUserId: string | null;
}

export function AnalysisTab({
  expenses,
  balances,
  currency,
  currentUserId,
}: AnalysisTabProps) {
  const t = useTranslations("analysisTab");
  const tCommon = useTranslations("common");
  const tCategory = useTranslations("categories");

  // Replace the ALL_LABEL placeholder with translated text
  const TIME_RANGES_LOCAL = TIME_RANGES.map((r) => (r.value === "all" ? { ...r, label: t("all") } : r));
  const locale = useLocale();
  const dateLocale = locale === "ar" ? ARABIC_LATIN_DIGITS : "en-US";
  const [timeRange, setTimeRange] = useState<TimeRange>("week");

  // ── Filtered Expenses by Time Range ──
  //
  // #619: every figure on this screen is one currency's. A row recorded in another currency is not
  // added to it - adding two currencies is only right when they share an exponent and never right
  // when they do not - so those rows are excluded here, once, rather than at eleven call sites. The
  // notice below the header says they exist; nothing on the screen pretends to have converted them.
  const filteredExpenses = useMemo(() => {
    const inRange =
      timeRange === "all"
        ? expenses
        : (() => {
            const days = TIME_RANGES.find((r) => r.value === timeRange)?.days ?? 30;
            const cutoff = new Date();
            cutoff.setDate(cutoff.getDate() - days);
            return expenses.filter((e) => new Date(e.created_at) >= cutoff);
          })();

    return inRange.filter((e) => !e.currency || e.currency === currency);
  }, [expenses, timeRange, currency]);

  // The currencies this screen left out, so the notice can name them rather than say "some rows".
  const excludedCurrencies = useMemo(() => {
    const codes = new Set<string>();
    for (const e of expenses) {
      if (e.currency && e.currency !== currency) codes.add(e.currency);
    }
    return [...codes].sort();
  }, [expenses, currency]);

  // ── Summary Stats ──
  const stats = useMemo(() => {
    const { totalMinor, readable, skipped } = sumMinorAmounts(
      filteredExpenses.map((e) => e.amount),
      currency
    );
    const count = filteredExpenses.length;
    // Display-only: an average of exact minor units is rounded once, here, and never summed. It
    // divides by the rows the total is actually made of rather than by every row on the screen: an
    // unreadable row is not part of the total, and dividing by it would understate the average.
    const avgMinor = averageMinor(totalMinor, readable);

    // Top category
    const catMap = sumByKey(
      filteredExpenses,
      (e) => (e.category as ExpenseCategory) || "other",
      currency
    );
    let topCat: ExpenseCategory = "other";
    let topCatMinor = 0;
    catMap.forEach((minor, cat) => {
      if (minor > topCatMinor) {
        topCatMinor = minor;
        topCat = cat;
      }
    });
    const topCatInfo = getCategoryInfo(topCat);

    return { totalMinor, count, avgMinor, skipped, topCat: topCatInfo, topCatMinor };
  }, [filteredExpenses, currency, tCommon]);

  // ── Category Breakdown ──
  const categoryData = useMemo(() => {
    const map = sumByKey(
      filteredExpenses,
      (e) => (e.category as ExpenseCategory) || "other",
      currency
    );
    return [...EXPENSE_CATEGORIES.filter((c) => (map.get(c.value) || 0) > 0)]
      .sort((a, b) => (map.get(b.value) || 0) - (map.get(a.value) || 0))
      .map((c) => ({
        name: c.value,
        label: `${c.emoji} ${tCategory(c.value)}`,
        value: map.get(c.value) || 0,
        color: CATEGORY_COLORS[c.value],
      }));
  }, [filteredExpenses, currency, tCategory]);

  // ── Top Spenders ──
  const topSpenders = useMemo(() => {
    const totals = sumByKey(filteredExpenses, (e) => e.paid_by, currency);
    const names = new Map<string, string>();
    filteredExpenses.forEach((e) => {
      if (names.has(e.paid_by)) return;
      names.set(
        e.paid_by,
        e.profiles?.display_name ||
          e.profiles?.full_name ||
          e.profiles?.username ||
          tCommon("unknown")
      );
    });
    return Array.from(totals.entries())
      .map(([id, amount]) => ({
        id,
        name: names.get(id) || tCommon("unknown"),
        amount,
      }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 6);
  }, [filteredExpenses, currency, tCommon]);

  // ── Monthly/Period Trend ──
  const trendData = useMemo(() => {
    const map = sumByKey(
      filteredExpenses,
      (e) => {
        const d = new Date(e.created_at);
        if (timeRange === "week" || timeRange === "2weeks") {
          // Daily for short ranges
          return d.toISOString().slice(0, 10);
        }
        // Monthly for longer ranges
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      },
      currency
    );
    return [...Array.from(map.entries())]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([period, total]) => ({
        period,
        total,
        label:
          timeRange === "week" || timeRange === "2weeks"
            ? new Date(period + "T00:00:00").toLocaleDateString(dateLocale, {
                month: "short",
                day: "numeric",
              })
            : new Date(period + "-01").toLocaleDateString(dateLocale, {
                month: "short",
                year: "2-digit",
              }),
      }));
  }, [filteredExpenses, timeRange, dateLocale, currency]);

  // ── Category Trend (stacked area) ──
  const categoryTrendData = useMemo(() => {
    if (timeRange === "week" || timeRange === "2weeks") {
      // Daily breakdown by category
      const dayMap = new Map<
        string,
        Record<ExpenseCategory, number>
      >();
      filteredExpenses.forEach((e) => {
        const d = new Date(e.created_at);
        const day = d.toISOString().slice(0, 10);
        const cat = (e.category as ExpenseCategory) || "other";
        const minor = readMinor(e.amount, currency);
        if (minor === null) return;
        if (!dayMap.has(day)) {
          dayMap.set(day, {} as Record<ExpenseCategory, number>);
        }
        const dayData = dayMap.get(day)!;
        dayData[cat] = (dayData[cat] || 0) + minor;
      });
      return [...Array.from(dayMap.entries())]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([day, catData]) => ({
          label: new Date(day + "T00:00:00").toLocaleDateString(dateLocale, {
            month: "short",
            day: "numeric",
          }),
          ...Object.fromEntries(
            EXPENSE_CATEGORIES.map((c) => [c.value, catData[c.value] || 0])
          ),
        }));
    } else {
      // Monthly breakdown by category
      const monthMap = new Map<
        string,
        Record<ExpenseCategory, number>
      >();
      filteredExpenses.forEach((e) => {
        const d = new Date(e.created_at);
        const month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        const cat = (e.category as ExpenseCategory) || "other";
        const minor = readMinor(e.amount, currency);
        if (minor === null) return;
        if (!monthMap.has(month)) {
          monthMap.set(month, {} as Record<ExpenseCategory, number>);
        }
        const monthData = monthMap.get(month)!;
        monthData[cat] = (monthData[cat] || 0) + minor;
      });
      return [...Array.from(monthMap.entries())]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, catData]) => ({
          label: new Date(month + "-01").toLocaleDateString(dateLocale, {
            month: "short",
            year: "2-digit",
          }),
          ...Object.fromEntries(
            EXPENSE_CATEGORIES.map((c) => [c.value, catData[c.value] || 0])
          ),
        }));
    }
  }, [filteredExpenses, timeRange, dateLocale, currency]);

  // ── Split Type Distribution ──
  const splitTypeData = useMemo(() => {
    const map = new Map<string, number>();
    filteredExpenses.forEach((e) => {
      const st = e.split_type || "equal";
      map.set(st, (map.get(st) || 0) + 1);
    });
    const colors: Record<string, string> = {
      equal: "#3b82f6",
      exact: "#f97316",
      custom: "#8b5cf6",
      percentage: "#14b8a6",
      shares: "#ec4899",
    };
    return [...Array.from(map.entries())]
      .sort(([, a], [, b]) => b - a)
      .map(([name, value]) => ({
        name,
        label: name.charAt(0).toUpperCase() + name.slice(1),
        value,
        color: colors[name] || "#6b7280",
      }));
  }, [filteredExpenses]);

  // ── Member Comparison ──
  const memberComparison = useMemo(() => {
    const memberNames = new Map(
      balances.map((balance) => [balance.user_id, balance.display_name])
    );
    const memberMap = new Map<string, { paid: number; owed: number }>();

    filteredExpenses.forEach((expense) => {
      const expenseMinor = readMinor(expense.amount, currency);
      if (expenseMinor === null) return;
      const payerEntry = memberMap.get(expense.paid_by) || { paid: 0, owed: 0 };
      payerEntry.paid += expenseMinor;
      memberMap.set(expense.paid_by, payerEntry);

      const splits = expense.expense_splits || [];
      // Display-only: an expense split evenly across its rows, rounded once in minor units and never
      // summed. The real split is on the row itself, which is read exactly below.
      const fallbackShare = averageMinor(expenseMinor, splits.length);

      splits.forEach((split) => {
        const share = readMinor(
          split.amount ?? split.split_amount ?? split.owed_amount,
          currency
        );
        const owedAmount = share !== null && share > 0 ? share : fallbackShare;
        if (owedAmount <= 0) return;

        const owedEntry = memberMap.get(split.user_id) || { paid: 0, owed: 0 };
        owedEntry.owed += owedAmount;
        memberMap.set(split.user_id, owedEntry);
      });
    });

    return Array.from(memberMap.entries())
      .map(([userId, data]) => {
        return {
          userId,
          name:
            userId === currentUserId
              ? t("you")
              : memberNames.get(userId) || t("member"),
          paid: data.paid,
          owed: data.owed,
        };
      })
      .sort((a, b) => b.paid - a.paid);
  }, [balances, filteredExpenses, currentUserId, currency, t]);

  // ── Top Expenses ──
  const topExpenses = useMemo(() => {
    return [...filteredExpenses]
      .sort(
        (a, b) =>
          (readMinor(b.amount, currency) ?? 0) -
          (readMinor(a.amount, currency) ?? 0)
      )
      .slice(0, 5);
  }, [filteredExpenses, currency]);

  // ── Daily breakdown for very short ranges ──
  const dailyData = useMemo(() => {
    if (timeRange !== "24h") return [];

    const hourMap = sumByKey(
      filteredExpenses,
      (e) =>
        new Date(e.created_at).toLocaleTimeString(dateLocale, {
          hour: "numeric",
          hour12: true,
        }),
      currency
    );
    return [...Array.from(hourMap.entries())]
      .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
      .map(([hour, total]) => ({ hour, total }));
  }, [filteredExpenses, timeRange, dateLocale, currency]);

  const trendChartData = timeRange === "24h" ? dailyData : trendData;

  // ── Empty State ──
  if (expenses.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 px-4">
        <motion.div
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.5 }}
          className="text-center"
        >
          <div className="relative mb-6 inline-flex">
            <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-500/10 to-purple-500/10">
              <BarChart3 className="h-10 w-10 text-text-tertiary" />
            </div>
          </div>
          <h3 className="mb-2 text-xl font-semibold text-text-primary">
            {t("noDataTitle")}
          </h3>
          <p className="text-sm text-text-secondary max-w-sm">
            {t("noDataDesc")}
          </p>
        </motion.div>
      </div>
    );
  }

  const maxSpenderAmount = topSpenders[0]?.amount || 1;

  return (
    <div className="space-y-5">
      {/* ── Header + Filter ── */}
      <motion.div
        initial={{ opacity: 0, y: -12 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
      >
        <div>
          <h2 className="text-lg font-bold text-text-primary">{t("analysisTitle")}</h2>
          <p className="text-xs text-text-secondary">
            {t("expenseCount", { count: filteredExpenses.length })}{" "}
            {timeRange !== "all" ? t("inSelectedPeriod") : t("total_label")}
          </p>
        </div>
        <TimeRangeFilter value={timeRange} onChange={setTimeRange} ranges={TIME_RANGES_LOCAL} label={t("timeRangeLabel")} />
      </motion.div>

      {/* #619: the figures below are the group currency's only, and this says which currencies are
          therefore missing from them. The codes are LTR runs inside an RTL sentence, so each carries
          its own isolate, the way every other interpolated run on this screen does. */}
      {excludedCurrencies.length > 0 && (
        <p className="text-xs text-text-tertiary">
          {t("otherCurrenciesExcluded", {
            currencies: excludedCurrencies.map((code) => `\u2068${code}\u2069`).join(" \u00b7 "),
          })}
        </p>
      )}

      {/* ── Stats Row ── */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          icon={<DollarSign className="h-4 w-4" />}
          label={t("totalSpent")}
          value={formatMoney(stats.totalMinor, currency, locale)}
          color="#3b82f6"
          delay={0.05}
        />
        <StatCard
          icon={<ReceiptText className="h-4 w-4" />}
          label={t("expensesLabel")}
          value={stats.count.toString()}
          subValue={`Avg ${formatMoney(stats.avgMinor, currency, locale)}`}
          color="#8b5cf6"
          delay={0.1}
        />
        <StatCard
          icon={<TrendingDown className="h-4 w-4" />}
          label={t("topCategory")}
          value={`${stats.topCat.emoji} ${tCategory(stats.topCat.value)}`}
          subValue={formatMoney(stats.topCatMinor, currency, locale)}
          color={CATEGORY_COLORS[stats.topCat.value]}
          delay={0.15}
        />
        <StatCard
          icon={<Crown className="h-4 w-4" />}
          label={t("topSpender")}
          value={
            topSpenders[0]
              ? topSpenders[0].id === currentUserId
                ? t("you")
                : topSpenders[0].name
              : "—"
          }
          subValue={
            topSpenders[0]
              ? formatMoney(topSpenders[0].amount, currency, locale)
              : undefined
          }
          color="#f59e0b"
          delay={0.2}
        />
      </div>

      {/* A row that could not be read exactly is left out of every figure below, so the total says
          so rather than quietly reading as complete. */}
      {stats.skipped > 0 && (
        <p className="text-xs text-text-tertiary">
          {t("skippedNotice", { count: stats.skipped })}
        </p>
      )}

      {/* ── Two Column: Category + Trend ── */}
      <div className="grid gap-5 md:grid-cols-2">
        {/* Category Breakdown (Pie) */}
        {categoryData.length > 0 && (
          <Card delay={0.25}>
            <CardHeader
              icon={<PieIcon className="h-5 w-5 text-blue-500" />}
              title={t("byCategory")}
              subtitle={t("spendingDistribution")}
            />
            <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
              <div className="h-44 w-44 shrink-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={categoryData}
                      cx="50%"
                      cy="50%"
                      innerRadius={45}
                      outerRadius={70}
                      paddingAngle={2}
                      dataKey="value"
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
                    <Tooltip content={<ChartTooltip currency={currency} locale={locale} />} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="flex flex-wrap gap-2 text-xs sm:flex-col">
                {categoryData.map((c) => (
                  <motion.div
                    key={c.name}
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    className="flex items-center gap-2"
                  >
                    <div
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: c.color }}
                    />
                    <span className="text-text-secondary">{c.label}</span>
                    <span className="ms-1 font-medium text-text-primary">
                      {formatMoney(c.value, currency, locale)}
                    </span>
                  </motion.div>
                ))}
              </div>
            </div>
          </Card>
        )}

        {/* Spending Trend */}
        {trendChartData.length > 0 && (
          <Card delay={0.3}>
            <CardHeader
              icon={<TrendingUp className="h-5 w-5 text-purple-500" />}
              title={t("spendingTrend")}
              subtitle={
                timeRange === "24h"
                  ? t("hourlyBreakdown")
                  : timeRange === "week" || timeRange === "2weeks"
                    ? t("dailyBreakdown")
                    : t("monthlyOverview")
              }
            />
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trendChartData}>
                  <defs>
                    <linearGradient id="areaGradient" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#8b5cf6" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#8b5cf6" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="var(--border)"
                    vertical={false}
                  />
                  <XAxis
                    dataKey={timeRange === "24h" ? "hour" : "label"}
                    tick={{ fill: "var(--text-tertiary)", fontSize: 11 }}
                    axisLine={{ stroke: "var(--border)" }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: "var(--text-tertiary)", fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    width={55}
                    tickFormatter={(v: number) => formatMoney(v, currency, locale)}
                  />
                  <Tooltip content={<ChartTooltip currency={currency} locale={locale} />} />
                  <Area
                    type="monotone"
                    dataKey="total"
                    stroke="#8b5cf6"
                    strokeWidth={2.5}
                    fill="url(#areaGradient)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </Card>
        )}
      </div>

      {/* ── Two Column: Top Spenders + Split Methods ── */}
      <div className="grid gap-5 md:grid-cols-2">
        {/* Top Spenders */}
        {topSpenders.length > 0 && (
          <Card delay={0.35}>
            <CardHeader
              icon={<Users className="h-5 w-5 text-orange-500" />}
              title={t("topSpenders")}
              subtitle={t("whoPaidTheMost")}
            />
            <div className="space-y-4">
              {topSpenders.map((s, i) => (
                <div key={s.id} className="flex items-center gap-3">
                  <span className="w-5 text-end text-xs font-medium text-text-tertiary">
                    {i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="truncate text-sm font-medium text-text-primary">
                        {s.id === currentUserId ? tCommon("you") : s.name}
                      </span>
                      <span className="shrink-0 text-sm font-bold text-text-primary">
                        {formatMoney(s.amount, currency, locale)}
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{
                          width: `${(s.amount / maxSpenderAmount) * 100}%`,
                        }}
                        transition={{
                          duration: 0.7,
                          delay: 0.4 + i * 0.08,
                          ease: [0.25, 0.46, 0.45, 0.94],
                        }}
                        className="h-full rounded-full"
                        style={{
                          backgroundColor:
                            SPENDER_COLORS[i % SPENDER_COLORS.length],
                        }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        )}

        {/* Split Methods */}
        {splitTypeData.length > 0 && (
          <Card delay={0.4}>
            <CardHeader
              icon={<BarChart3 className="h-5 w-5 text-teal-500" />}
              title={t("splitMethods")}
              subtitle={t("howExpensesDivided")}
            />
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={splitTypeData} layout="vertical">
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="var(--border)"
                    horizontal={false}
                  />
                  <XAxis
                    type="number"
                    tick={{ fill: "var(--text-tertiary)", fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    allowDecimals={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="label"
                    tick={{ fill: "var(--text-secondary)", fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    width={80}
                  />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      return (
                        <div className="rounded-xl border border-border bg-surface/95 px-3 py-2 shadow-xl backdrop-blur-sm">
                          <p className="text-xs text-text-secondary">
                            {payload[0].payload.label}
                          </p>
                          <p className="text-sm font-bold text-text-primary">
                            {payload[0].value} expense
                            {payload[0].value !== 1 ? "s" : ""}
                          </p>
                        </div>
                      );
                    }}
                  />
                  <Bar dataKey="value" radius={[0, 8, 8, 0]}>
                    {splitTypeData.map((entry, i) => (
                      <Cell key={i} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
        )}
      </div>

      {/* ── Category Over Time (Stacked Area/Bar) ── */}
      {categoryTrendData.length > 1 && (
        <Card delay={0.45}>
          <CardHeader
            icon={<ArrowUpRight className="h-5 w-5 text-emerald-700 dark:text-emerald-400" />}
            title={t("categoryOverTime")}
            subtitle={t("categoryOverTimeSub")}
          />
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={categoryTrendData}>
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="var(--border)"
                  vertical={false}
                />
                <XAxis
                  dataKey="label"
                  tick={{ fill: "var(--text-tertiary)", fontSize: 11 }}
                  axisLine={{ stroke: "var(--border)" }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: "var(--text-tertiary)", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={55}
                  tickFormatter={(v: number) => formatMoney(v, currency, locale)}
                />
                <Tooltip content={<ChartTooltip currency={currency} locale={locale} />} />
                <Bar stackId="category" dataKey="food" fill={CATEGORY_COLORS.food} />
                <Bar
                  stackId="category"
                  dataKey="transport"
                  fill={CATEGORY_COLORS.transport}
                />
                <Bar
                  stackId="category"
                  dataKey="housing"
                  fill={CATEGORY_COLORS.housing}
                />
                <Bar
                  stackId="category"
                  dataKey="entertainment"
                  fill={CATEGORY_COLORS.entertainment}
                />
                <Bar
                  stackId="category"
                  dataKey="shopping"
                  fill={CATEGORY_COLORS.shopping}
                />
                <Bar stackId="category" dataKey="health" fill={CATEGORY_COLORS.health} />
                <Bar
                  stackId="category"
                  dataKey="education"
                  fill={CATEGORY_COLORS.education}
                />
                <Bar stackId="category" dataKey="travel" fill={CATEGORY_COLORS.travel} />
                <Bar
                  stackId="category"
                  dataKey="utilities"
                  fill={CATEGORY_COLORS.utilities}
                />
                <Bar stackId="category" dataKey="other" fill={CATEGORY_COLORS.other} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      {/* ── Member Comparison ── */}
      {memberComparison.length > 0 && (
        <Card delay={0.5}>
          <CardHeader
            icon={<Users className="h-5 w-5 text-pink-500" />}
            title={t("memberComparison")}
            subtitle={t("paidVsOwed")}
          />
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={memberComparison}>
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="var(--border)"
                  vertical={false}
                />
                <XAxis
                  dataKey="name"
                  tick={{ fill: "var(--text-tertiary)", fontSize: 11 }}
                  axisLine={{ stroke: "var(--border)" }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: "var(--text-tertiary)", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={55}
                  tickFormatter={(v: number) => formatMoney(v, currency, locale)}
                />
                <Tooltip content={<ChartTooltip currency={currency} locale={locale} />} />
                <Bar dataKey="paid" fill="#3b82f6" radius={[4, 4, 0, 0]} name={t('paid')} />
                <Bar dataKey="owed" fill="#ec4899" radius={[4, 4, 0, 0]} name={t('owed')} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      {/* ── Largest Expenses ── */}
      {topExpenses.length > 0 && (
        <Card delay={0.55}>
          <CardHeader
            icon={<Receipt className="h-5 w-5 text-amber-700 dark:text-amber-300" />}
            title={t("largestExpenses")}
            subtitle={t("top5ByAmount")}
          />
          <div className="space-y-2">
            {topExpenses.map((e) => {
              const cat = getCategoryInfo(e.category);
              return (
                <div
                  key={e.id}
                  className="group flex items-center gap-3 rounded-xl bg-surface-2/40 px-3 py-2.5 transition-colors duration-200 hover:bg-surface-2/70"
                >
                  <span className="text-base">{cat.emoji}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-text-primary">
                      <bdi>{e.name}</bdi>
                    </p>
                    <p className="text-xs text-text-tertiary">
                      {new Date(e.created_at).toLocaleDateString(dateLocale, {
                        month: "short",
                        day: "numeric",
                      })}{" "}
                      ·{" "}
                      {e.paid_by === currentUserId
                        ? t("you")
                        : e.profiles?.display_name ||
                          e.profiles?.full_name ||
                          tCommon("unknown")}
                    </p>
                  </div>
                  <span className="shrink-0 text-sm font-bold text-text-primary">
                    {minorText(e.amount, currency, locale)}
                  </span>
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
}