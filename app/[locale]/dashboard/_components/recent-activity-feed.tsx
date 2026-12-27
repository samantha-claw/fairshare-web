"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { ARABIC_LATIN_DIGITS } from "@/lib/format-locale";
import { Link } from "@/i18n/navigation";
import { Avatar } from "@/components/ui/avatar";
import { formatStoredAmount } from "@/lib/money";
import { Clock, Zap } from "lucide-react";
import { useTranslations, useLocale } from "next-intl";
import type { RecentExpense } from "@/types/dashboard";

// ==========================================
// ⚙️ LOGIC
// ==========================================

function getRelativeTime(dateStr: string, t: ReturnType<typeof useTranslations>, locale: string): string {
  const now = new Date();
  const then = new Date(dateStr);
  const diff = now.getTime() - then.getTime();
  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (minutes < 1) return t("justNow");
  if (minutes < 60) return t("minutesAgo", { minutes });
  if (hours < 24) return t("hoursAgo", { hours });
  if (days < 7) return t("daysAgo", { days });
  
  const mappedLocale = locale === "ar" ? ARABIC_LATIN_DIGITS : "en-US";
  return then.toLocaleDateString(mappedLocale, { month: "short", day: "numeric" });
}

const DOT_COLORS = [
  "bg-text-primary",
  "bg-emerald-500",
  "bg-amber-500",
  "bg-rose-500",
  "bg-purple-500",
  "bg-cyan-500",
  "bg-pink-500",
  "bg-blue-500",
];

// ==========================================
// 🧩 TYPES
// ==========================================
interface RecentActivityFeedProps {
  expenses: RecentExpense[];
}

// ==========================================
// 🎨 UI RENDER
// ==========================================
export function RecentActivityFeed({ expenses }: RecentActivityFeedProps) {
  const t = useTranslations("recentActivity");
  const tCommon = useTranslations("common");
  const tTime = useTranslations("time");
  const locale = useLocale();

  if (expenses.length === 0) {
    return (
      <div className="rounded-3xl border border-border bg-surface p-8 text-center shadow-sm">
        <Clock className="mx-auto mb-3 h-10 w-10 text-text-tertiary" />
        <p className="text-sm font-medium text-text-secondary">{t("noActivity")}</p>
        <p className="mt-1 text-xs text-text-tertiary">{t("noActivityDesc")}</p>
      </div>
    );
  }

  return (
    <div className="rounded-3xl border border-border bg-surface p-6 shadow-sm">
      <div className="mb-5 flex items-center gap-2">
        <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-50">
          <Zap className="h-4 w-4 text-text-primary" />
        </div>
        <h3 className="text-sm font-bold text-text-primary">{t("title")}</h3>
        {/* #662: the widget shows the latest few; the whole log is its own page. */}
        <Link
          href="/dashboard/activity"
          className="ms-auto text-xs font-medium text-text-secondary transition-colors hover:text-text-primary"
        >
          {tCommon("viewAll")}
        </Link>
      </div>

      <div className="relative space-y-1">
        {/* Timeline Line */}
        <div className="absolute bottom-0 start-[15px] top-0 w-px bg-gradient-to-b from-gray-200 via-gray-100 to-transparent" />

        {expenses.map((expense, index) => {
          const dotColor = DOT_COLORS[index % DOT_COLORS.length];
          const paidByName = expense.paid_by_profile?.display_name || tCommon("someone");
          const paidByAvatar = expense.paid_by_profile?.avatar_url || "";
          const groupName = expense.expense_group?.name || tCommon("unknown");

          return (
            <Link
              key={expense.id}
              href={`/dashboard/groups/${expense.group_id}`}
              className="group relative flex items-start gap-4 rounded-2xl p-3 transition-all hover:bg-surface-2/80"
            >
              {/* Timeline Dot */}
              <div className="relative z-10 mt-1.5 flex-shrink-0">
                <div className={`h-[9px] w-[9px] rounded-full ${dotColor} ring-4 ring-white`} />
              </div>

              {/* Avatar */}
              <div className="flex-shrink-0">
                <Avatar src={paidByAvatar} name={paidByName} size="sm" />
              </div>

              {/* Content */}
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-text-primary group-hover:text-text-primary">
                      <bdi>{expense.name}</bdi>
                    </p>
                    <p className="mt-0.5 truncate text-xs text-text-secondary">
                      {/* #660: two user-entered names and a separator in one text node. The sweep that
                          isolated the expense name above missed this line because it carries two
                          interpolations, not one, so a name starting with a bracket still moved the
                          bracket away from the name in Arabic. */}
                      <bdi>{paidByName}</bdi> • <bdi>{groupName}</bdi>
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-0.5">
                    <span className="whitespace-nowrap font-mono text-sm font-bold text-text-primary">
                      {formatStoredAmount(
                        expense.amount,
                        // #406: the currency the expense was recorded in, which get_dashboard_data
                        // sends on the row itself. Nothing renders this component today; it is fixed
                        // here so that reviving it does not revive the wrong label. The group's
                        // currency is the fallback only for a payload that predates that field, and
                        // "USD" is the formatter's own default when there is no group at all - the
                        // same value it already uses for an unknown code.
                        expense.currency ?? expense.expense_group?.currency ?? "USD",
                        locale
                      )}
                    </span>
                    <span className="whitespace-nowrap text-[10px] text-text-tertiary">
                      {getRelativeTime(expense.created_at, tTime, locale)}
                    </span>
                  </div>
                </div>
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
