"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
// #477: the locale-aware Link, like every other dashboard screen. `next/link` with `/dashboard` pushes
// the path without the `[locale]` segment - the same defect #276/#278/#279 fixed in the auth, profile
// and settings hooks - and this page is reached from a group that has just been archived, so landing
// an Arabic reader on /en/dashboard would be the first thing they saw of the feature.
import { Link } from "@/i18n/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Archive, ArrowLeft } from "lucide-react";

import { useArchivedGroups } from "@/hooks/use-archived-groups";
import { formatStoredAmount } from "@/lib/money";

// ==========================================
// 🎨 UI
// ==========================================

/**
 * The archived groups, read-only.
 *
 * #477: a group that holds a settled settlement can never be deleted - the sender cannot cancel it and
 * no policy allows removing it - so the owner archives it instead. Archiving keeps the financial
 * history and makes the group read-only; `my_group_balances()` stops returning it, and this page reads
 * it back through `my_archived_groups()`.
 *
 * Nothing here writes. There is no archive or unarchive control on this page on purpose: the only
 * action the database offers on an archived group is reading it, and a button that always refuses is
 * worse than no button.
 */
export default function ArchivedGroupsPage() {
  const t = useTranslations("archive");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const { loading, failed, groups } = useArchivedGroups();

  // #477: when the group was archived, in the page's own locale - a date is data, so `Intl` formats it
  // and the catalogue does not carry it. A value that will not parse returns null and the card falls
  // back to the undated line rather than printing "Invalid Date".
  const archivedDate = (iso: string): string | null => {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return null;
    return new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(date);
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6">
      <Link
        href="/dashboard"
        className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-text-secondary hover:text-text-primary"
      >
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
        {t("backToGroups")}
      </Link>

      <div className="mb-5 flex items-center gap-2">
        <Archive className="h-5 w-5 text-text-secondary" />
        <h1 className="text-lg font-bold text-text-primary">{t("title")}</h1>
      </div>
      <p className="mb-5 text-sm text-text-secondary">{t("subtitle")}</p>

      {loading ? (
        <p className="text-sm text-text-secondary">{tCommon("loading")}</p>
      ) : failed ? (
        // The two states look identical on screen and only one of them is true, so they are not
        // collapsed into "nothing here".
        <p role="alert" className="rounded-xl border border-negative/40 bg-negative/10 p-4 text-sm text-negative">
          {t("failed")}
        </p>
      ) : groups.length === 0 ? (
        <div className="rounded-xl border border-border bg-surface-2/50 p-6 text-center">
          <p className="text-sm font-medium text-text-primary">{t("emptyTitle")}</p>
          <p className="mt-1 text-xs text-text-secondary">{t("emptyBody")}</p>
        </div>
      ) : (
        <ul className="space-y-2">
          {groups.map((group) => {
            const since = group.archivedAt ? archivedDate(group.archivedAt) : null;
            return (
              <li key={group.groupId}>
                <Link
                  href={`/dashboard/groups/${group.groupId}`}
                  className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface p-4 hover:border-text-tertiary"
                >
                  <span className="min-w-0">
                    {/* #660: a group name is user-entered, so it is isolated in a <bdi> rather than left
                        to the paragraph's direction. */}
                    <bdi className="block truncate text-sm font-semibold text-text-primary">
                      <bdi>{group.name}</bdi>
                    </bdi>
                    {/* #477: the date the group was archived, when the read carries one. "Read-only"
                        on its own is a state with no history, and for a group archived months ago the
                        date is the only thing that says when. */}
                    <span className="mt-0.5 block text-xs text-text-secondary">
                      {since ? t("readOnlySince", { date: since }) : t("readOnly")}
                    </span>
                  </span>
                  {/* #477: an archived group can hold money in more than one currency, and those buckets
                      are never added together - the overview keeps them side by side (#112, #615), so
                      this list does the same rather than showing a single figure that is not a sum. */}
                  <span className="flex shrink-0 flex-col items-end gap-0.5 text-sm font-medium text-text-primary">
                    {group.balances.map((balance) => (
                      <span key={balance.currency} className="tabular-nums">
                        {formatStoredAmount(balance.netBalance, balance.currency, locale)}
                      </span>
                    ))}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
