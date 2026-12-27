"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useActivityFeed } from "@/hooks/use-activity-feed";
import {
  dayLabel,
  matchesFilter,
  withDayKeys,
  type ActivityFilter,
} from "@/lib/activity/feed";
import { ActivityRow } from "./_components/activity-row";

// ==========================================
// 🧩 TYPES
// ==========================================
const FILTERS: ActivityFilter[] = ["all", "expenses", "settlements", "group"];

// ==========================================
// 🎨 UI RENDER
// ==========================================
/**
 * Activity as its own destination (#662): every group's log in one place, day-grouped.
 *
 * The design is the three candidates the lanes voted for, applied to the app's own tokens: the row
 * grammar from candidate 1, the segmented filter strip from candidate 2 without counts or an unread
 * badge, and the day grouping from candidate 3 without a count badge. Monochrome throughout, no
 * accent, and no motion beyond the app's existing 200ms hover - so there is nothing here that needs a
 * reduced-motion guard it does not already inherit.
 *
 * Digits are Western in both locales (LEAD's ruling on #181), and since #181 the whole app is: no
 * surface asks for Arabic-Indic digits, which `tests/digits-latin-ar.test.ts` scans for.
 */
export default function ActivityPage() {
  const t = useTranslations("activity");
  const locale = useLocale();
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const { rows, loading, loadingMore, failed, exhausted, loadMore, reload } = useActivityFeed();

  // One `now` for the whole render, so every row's relative time is measured against the same instant
  // and two rows cannot disagree about how long ago they were.
  const now = useMemo(() => new Date(), []);

  // The reader's zone, resolved once. The day keys and the day labels must agree, so both take it.
  const timeZone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  }, []);

  const visible = useMemo(
    () => withDayKeys(rows.filter((row) => matchesFilter(row, filter)), timeZone),
    [rows, filter, timeZone]
  );

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6">
      <header className="flex items-baseline justify-between gap-3">
        <h1 className="text-2xl font-bold text-text-primary">{t("title")}</h1>
        {/* The count is the number of rows actually loaded, and it is only printed once the feed is
            exhausted - a number that silently means "what we have fetched so far" is worse than none. */}
        {exhausted && !failed ? (
          <span className="text-xs text-text-tertiary">{t("count", { count: visible.length })}</span>
        ) : null}
      </header>

      {/* Segmented control, no counts and no unread badge - the vote was explicit on both. */}
      <div
        role="tablist"
        aria-label={t("filterLabel")}
        className="mt-4 flex w-full gap-1 rounded-xl bg-surface-2 p-1"
      >
        {FILTERS.map((option) => {
          const selected = filter === option;
          return (
            <button
              key={option}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setFilter(option)}
              className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-text-primary/30 ${
                selected
                  ? "bg-surface text-text-primary shadow-sm"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              {t(`filter.${option}` as "filter.all")}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="flex min-h-[40vh] items-center justify-center">
          <div className="flex items-center gap-2 text-text-secondary">
            <Spinner className="h-5 w-5" />
            {t("loading")}
          </div>
        </div>
      ) : failed ? (
        <div className="mt-8 rounded-2xl border border-border bg-surface p-6 text-center">
          <p className="text-sm text-text-secondary">{t("failed")}</p>
          <Button variant="secondary" size="sm" className="mt-3" onClick={() => void reload()}>
            {t("retry")}
          </Button>
        </div>
      ) : visible.length === 0 ? (
        <div className="flex flex-col items-center py-16 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-2">
            <Clock className="h-6 w-6 text-text-tertiary" aria-hidden="true" />
          </div>
          <p className="text-sm font-medium text-text-secondary">{t("emptyTitle")}</p>
          <p className="mt-0.5 text-xs text-text-tertiary">{t("emptyBody")}</p>
        </div>
      ) : (
        <div className="mt-6">
          {visible.map((row, index) => {
            const previous = index > 0 ? visible[index - 1] : null;
            // A day that straddles a page boundary appends without repeating its header: the key is
            // carried by the previous row rather than reset per page.
            const startsDay = !previous || previous.dayKey !== row.dayKey;
            const named = startsDay
              ? dayLabel(row.dayKey, now, timeZone, {
                  today: t("today"),
                  yesterday: t("yesterday"),
                })
              : null;
            return (
              <div key={`${row.id}`}>
                {startsDay ? (
                  <h2 className="mt-4 border-t border-border pt-3 text-xs font-semibold uppercase tracking-wider text-text-tertiary">
                    {named ??
                      new Date(row.created_at).toLocaleDateString(locale === "ar" ? "ar" : "en-GB", {
                        timeZone,
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })}
                  </h2>
                ) : null}
                <ActivityRow row={row} now={now} />
              </div>
            );
          })}

          {!exhausted ? (
            <div className="mt-4 flex justify-center">
              <Button
                variant="secondary"
                size="sm"
                loading={loadingMore}
                onClick={() => void loadMore()}
              >
                {t("loadMore")}
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
