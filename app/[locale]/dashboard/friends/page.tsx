"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { useState, useMemo } from "react";
import { useRouter } from "@/i18n/navigation";
import { useFriends } from "@/hooks/use-friends";
import { PendingRequests } from "./_components/pending-requests";
import { FriendsList } from "./_components/friends-list";
import { FriendsEmptyState } from "@/components/ui/empty-states";
import { sortFriends } from "@/lib/friends-sort";
import { HeartHandshake, UserCheck, UserPlus, Search, SortAsc, SortDesc } from "lucide-react";
import { motion } from "framer-motion";
import { useTranslations } from "next-intl";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type SortOption = "name" | "recent";
type SortDirection = "asc" | "desc";

// ==========================================
// 🎨 UI RENDER — SKELETON
// ==========================================
function PageSkeleton() {
  return (
    <div className="min-h-screen bg-surface">
      <div className="mx-auto max-w-6xl animate-pulse px-4 py-10 sm:px-6">
        <div className="mb-8 h-10 w-64 rounded-lg bg-surface-2" />
        <div className="mb-8 h-40 rounded-3xl bg-surface-2/50" />
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="h-[380px] rounded-3xl bg-surface-2/40" />
          ))}
        </div>
      </div>
    </div>
  );
}

// ==========================================
// 🎨 UI RENDER — PAGE
// ==========================================
export default function FriendsPage() {
  const router = useRouter();
  const t = useTranslations();
  const f = useFriends();
  
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<SortOption>("name");
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");

  // #575: one value, one meaning, the same shape as the expense filters. The box holds what the user
  // typed; the decision to filter and the string that is matched are both this trimmed value. Before,
  // the filter trimmed to decide and matched the raw string, so ` sam ` filtered and found nothing -
  // and the empty state below read the raw value, so it could say "no friends" about a list that was
  // never filtered.
  const query = searchQuery.trim();

  // Filter and sort friends
  const filteredAndSortedFriends = useMemo(() => {
    let result = [...f.friends];
    
    // Filter by search
    if (query) {
      const needle = query.toLowerCase();
      result = result.filter(friend => 
        (friend.friend_display_name || friend.friend_username || "").toLowerCase().includes(needle) ||
        (friend.friend_username || "").toLowerCase().includes(needle)
      );
    }
    
    // Sort (#339: the rule lives in lib/friends-sort.ts so it can be tested as an order, not through
    // a select element. `get_my_friends` now returns friendship_updated_at, which is what "recent"
    // reads - it used to read a field the RPC never sent, so the control did nothing.)
    return sortFriends(result, sortBy, sortDirection);
  }, [f.friends, query, sortBy, sortDirection]);

  // Toggle sort direction
  const toggleSortDirection = () => {
    setSortDirection(prev => prev === "asc" ? "desc" : "asc");
  };

  if (f.loading) return <PageSkeleton />;

  const hasFriends = f.friends.length > 0;
  const friendsLoaded = !f.loadingFriends;

  return (
    <div className="min-h-screen bg-surface md:pb-10">
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        {/* ── Page Header ────────────────────────────── */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="mb-8 flex items-center justify-between gap-4"
        >
          <div className="flex items-center gap-4">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-text-primary shadow-lg">
              <HeartHandshake className="h-7 w-7 text-surface" />
            </div>
            <div>
              <h1 className="text-3xl font-black tracking-tight text-text-primary sm:text-4xl">
                {t('friends.title')}
              </h1>
              <p className="text-sm text-text-secondary">
                {hasFriends ? t('dashboard.connections', { count: f.friends.length }) : t('dashboard.manageConnections')}
                {f.pendingRequests.length > 0 && ` · ${f.pendingRequests.length} ${t('dashboard.pending')}`}
              </p>
            </div>
          </div>
          
          {/* Add Friend Button */}
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => router.push("/dashboard/friends/add")}
            className="flex items-center gap-2 rounded-xl bg-text-primary px-4 py-2.5 text-sm font-semibold text-surface shadow-sm transition-all hover:opacity-90"
          >
            <UserPlus className="h-4 w-4" />
            <span className="hidden sm:inline">{t('friends.addFriend')}</span>
          </motion.button>
        </motion.div>

        {/* ── Main Layout ────────────────────────────── */}
        <div className="grid gap-6 lg:grid-cols-5">
          {/* Left Sidebar — Pending Requests */}
          <motion.div
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.2 }}
            className="space-y-6 lg:col-span-2"
          >
            <PendingRequests
              incoming={f.pendingRequests}
              outgoing={f.outgoingRequests}
              loadingPending={f.loadingPending}
              acceptingId={f.acceptingId}
              decliningId={f.decliningId}
              cancellingId={f.cancellingId}
              onAccept={f.handleAcceptRequest}
              onDecline={f.handleDeclineRequest}
              onCancel={f.handleCancelRequest}
            />
          </motion.div>

          {/* Right Content — Friends Grid */}
          <motion.div
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.3 }}
            className="lg:col-span-3"
          >
            {/* Section Header with Search & Sort */}
            <div className="mb-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-positive-bg">
                    <UserCheck className="h-4 w-4 text-positive" />
                  </div>
                  <h2 className="text-base font-bold text-text-primary">
                    {t('friends.yourFriends')}
                  </h2>
                  {hasFriends && (
                    <span className="rounded-full bg-positive-bg px-2.5 py-0.5 text-xs font-bold text-positive">
                      {f.friends.length}
                    </span>
                  )}
                </div>
              </div>

              {/* Search & Sort Controls */}
              {hasFriends && (
                <div className="flex flex-wrap items-center gap-2">
                  {/* Search Input */}
                  <div className="relative flex-1 min-w-[150px] max-w-xs">
                    <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-tertiary" />
                    <input
                      type="text"
                      placeholder={t('friends.searchPlaceholder')}
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="w-full rounded-lg border border-border bg-surface py-2 ps-9 pe-3 text-sm text-text-primary placeholder:text-text-tertiary focus:border-text-secondary focus:outline-none focus:ring-2 focus:ring-text-secondary"
                    />
                  </div>

                  {/* Sort Dropdown */}
                  <Select value={sortBy} onValueChange={(v: string) => setSortBy(v as SortOption)}>
                    <SelectTrigger className="w-[130px]">
                      <SelectValue placeholder={t('friends.sortBy')} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="name">{t('friends.sortByName')}</SelectItem>
                      <SelectItem value="recent">{t('friends.sortByRecent')}</SelectItem>
                    </SelectContent>
                  </Select>

                  {/* Sort Direction Toggle */}
                  <button
                    type="button"
                    onClick={toggleSortDirection}
                    className="flex h-8 items-center gap-1 rounded-lg border border-border bg-surface px-2.5 text-sm font-medium text-text-secondary transition-colors hover:bg-surface-2 hover:text-text-primary"
                    title={sortDirection === "asc" ? t('friends.ascending') : t('friends.descending')}
                  >
                    {sortDirection === "asc" ? (
                      <SortAsc className="h-4 w-4" />
                    ) : (
                      <SortDesc className="h-4 w-4" />
                    )}
                  </button>
                </div>
              )}
            </div>

            {/* Friends Grid or Empty State */}
            {friendsLoaded && !hasFriends ? (
              <div className="flex min-h-[60vh] items-center justify-center">
                <FriendsEmptyState onFindFriends={() => router.push("/dashboard/friends/add")} />
              </div>
            ) : query && filteredAndSortedFriends.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <Search className="h-12 w-12 text-text-tertiary mb-4" />
                <p className="text-lg font-semibold text-text-primary mb-1">
                  {t('friends.noFriendsFound')}
                </p>
                <p className="text-sm text-text-secondary">
                  {t('friends.tryDifferentSearch')}
                </p>
              </div>
            ) : (
              <FriendsList
                friends={filteredAndSortedFriends}
                loading={f.loadingFriends}
                onRemoveFriend={f.handleRemoveFriend}
              />
            )}
          </motion.div>
        </div>
      </div>
    </div>
  );
}
