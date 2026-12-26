"use client";

import { useState, useMemo } from "react";
// #477: the locale-aware Link, like every other dashboard screen, so the archive path keeps its
// `[locale]` segment.
import { Link, useRouter } from "@/i18n/navigation";
import { Archive, Users, Search, SortAsc, SortDesc } from "lucide-react";
import { useDashboard } from "@/hooks/use-dashboard";
import { GroupsBentoGrid } from "@/app/[locale]/dashboard/_components/groups-bento-grid";
import { GroupsEmptyState } from "@/components/ui/empty-states";
import { useLocale, useTranslations } from "next-intl";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type SortOption = "name" | "activity" | "cashflow";
type SortDirection = "asc" | "desc";
type SortableGroup = {
  group_name: string;
  net_balance: number;
  updated_at?: string;
  created_at?: string;
};

function parseTimestamp(value?: string): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function GroupsPageSkeleton() {
  return (
    <div className="mx-auto w-full max-w-6xl animate-pulse px-4 py-8 sm:px-6">
      <div className="mb-8 h-10 w-56 rounded-lg bg-surface-2" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className="h-48 rounded-3xl bg-surface-2/40" />
        <div className="h-48 rounded-3xl bg-surface-2/40" />
        <div className="h-48 rounded-3xl bg-surface-2/40" />
      </div>
    </div>
  );
}

export default function GroupsPage() {
  const router = useRouter();
  const { groups, loading, userId } = useDashboard();
  const t = useTranslations();
  // #477: the archive page's own heading, reused as this link's label - the words are already in both
  // catalogues and a link that reads "Archived groups" needs no copy of its own.
  const tArchive = useTranslations("archive");
  const locale = useLocale();
  
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<SortOption>("name");
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");
  const trimmedSearchQuery = searchQuery.trim();

  // Filter and sort groups
  const filteredAndSortedGroups = useMemo(() => {
    let result = [...groups];
    
    // Filter by search
    if (trimmedSearchQuery) {
      const query = trimmedSearchQuery.toLowerCase();
      result = result.filter(g => 
        g.group_name.toLowerCase().includes(query)
      );
    }
    
    // Sort
    result.sort((a, b) => {
      let comparison = 0;
      
      switch (sortBy) {
        case "name":
          comparison = a.group_name.localeCompare(b.group_name, locale, { sensitivity: "base" });
          break;
        case "activity": {
          // Use updated_at if available, otherwise fall back to created_at
          const aGroup = a as SortableGroup;
          const bGroup = b as SortableGroup;
          const aDate = aGroup.updated_at ?? aGroup.created_at;
          const bDate = bGroup.updated_at ?? bGroup.created_at;
          comparison = parseTimestamp(aDate) - parseTimestamp(bDate);
          break;
        }
        case "cashflow":
          comparison = Math.abs(a.net_balance) - Math.abs(b.net_balance);
          break;
      }
      
      return sortDirection === "asc" ? comparison : -comparison;
    });
    
    return result;
  }, [groups, trimmedSearchQuery, sortBy, sortDirection, locale]);

  // Toggle sort direction
  const toggleSortDirection = () => {
    setSortDirection(prev => prev === "asc" ? "desc" : "asc");
  };

  if (loading) {
    return <GroupsPageSkeleton />;
  }

  // #477: the way into the archive, kept on this screen in both branches. The case that needs it most
  // is the empty one - an owner whose only group holds a settled settlement archives it, and with no
  // active groups left this page would otherwise show an empty state and no route to what they just
  // archived. The archive page's own empty state explains what archiving is, so a link that leads
  // somewhere empty teaches rather than dead-ends. The label is `archive.title`, the words the page
  // itself uses, so the link needs no copy of its own.
  const archiveLink = (
    <Link
      href="/dashboard/groups/archived"
      // #477: below `sm` the header row has no room for two labelled controls - at 390px both this
      // link and New Group wrapped to two lines. The icon stays and the words go `sr-only` rather
      // than `hidden`, so the link keeps a name for a screen reader even when nothing is drawn;
      // `aria-label` carries the same words so the name does not depend on the hidden child. From
      // `sm` up the label shows, the way the sort-direction button beside it does.
      aria-label={tArchive("title")}
      className="flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-border bg-surface px-3 text-sm font-medium text-text-secondary transition-colors hover:bg-surface-2 hover:text-text-primary"
    >
      <Archive className="h-4 w-4" />
      <span className="sr-only sm:not-sr-only">{tArchive("title")}</span>
    </Link>
  );

  if (groups.length === 0) {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
        <div className="mb-6 flex justify-end">{archiveLink}</div>
        <div className="flex min-h-[60vh] items-center justify-center px-4">
          <GroupsEmptyState
            onCreateGroup={() => router.push("/dashboard/groups/new")}
            onJoinGroup={() => router.push("/join")}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
      {/* ── Page Header ───────────────────────────── */}
      <div className="mb-8 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-text-primary shadow-lg">
            <Users className="h-5 w-5 text-surface" />
          </div>
          <div>
            <h1 className="text-2xl font-black tracking-tight text-text-primary sm:text-3xl">
              {t('groups.title')}
            </h1>
            <p className="text-sm text-text-secondary">
              {t('dashboard.groups', { count: groups.length })}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {archiveLink}
          <button
            type="button"
            onClick={() => router.push("/dashboard/groups/new")}
            className="rounded-xl bg-text-primary px-4 py-2 text-sm font-semibold text-surface transition-colors hover:opacity-90"
          >
            {t('groups.newGroup')}
          </button>
        </div>
      </div>

      {/* ── Search & Sort Controls ────────────────── */}
      <div className="mb-6 flex flex-wrap items-center gap-3">
        {/* Search Input */}
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-tertiary" />
          <input
            type="text"
            placeholder={t('groups.searchPlaceholder')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label={t('groups.searchGroupsAria')}
            className="w-full rounded-xl border border-border bg-surface py-2 ps-10 pe-4 text-sm text-text-primary placeholder:text-text-tertiary focus:border-border-2 focus:outline-none"
          />
        </div>

        {/* Sort Dropdown */}
        <Select value={sortBy} onValueChange={(v: string) => setSortBy(v as SortOption)}>
          <SelectTrigger className="w-[160px]">
            <SelectValue placeholder={t('groups.sortBy')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="name">{t('friends.sortByName')}</SelectItem>
            <SelectItem value="activity">{t('groups.sortByActivity')}</SelectItem>
            <SelectItem value="cashflow">{t('groups.sortByCashflow')}</SelectItem>
          </SelectContent>
        </Select>

        {/* Sort Direction Toggle */}
        <button
          type="button"
          onClick={toggleSortDirection}
          className="flex h-9 items-center gap-1.5 rounded-xl border border-border bg-surface px-3 text-sm font-medium text-text-secondary transition-colors hover:bg-surface-2 hover:text-text-primary"
          title={sortDirection === "asc" ? t('groups.ascending') : t('groups.descending')}
        >
          {sortDirection === "asc" ? (
            <SortAsc className="h-4 w-4" />
          ) : (
            <SortDesc className="h-4 w-4" />
          )}
          <span className="hidden sm:inline">
            {sortDirection === "asc" ? t('groups.asc') : t('groups.desc')}
          </span>
        </button>
      </div>

      {/* ── Groups Grid ───────────────────────────── */}
      {filteredAndSortedGroups.length === 0 && trimmedSearchQuery ? (
        <div className="flex flex-col items-center justify-center py-12 text-center">
          <Search className="h-12 w-12 text-text-tertiary mb-4" />
          <p className="text-lg font-semibold text-text-primary mb-1">
            {t('groups.noGroupsFound')}
          </p>
          <p className="text-sm text-text-secondary">
            {t('groups.tryDifferentSearch')}
          </p>
        </div>
      ) : (
        <GroupsBentoGrid groups={filteredAndSortedGroups} userId={userId} />
      )}
    </div>
  );
}
