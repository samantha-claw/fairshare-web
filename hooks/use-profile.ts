"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "@/i18n/navigation";
import { createClient } from "@/lib/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useLocale, useTranslations } from "next-intl";
import type {
  UserProfile,
  FriendStatus,
  ProfileGroup,
  ProfileActivity,
  ProfileStats,
} from "@/types/profile";
import { profileBalances, readProfileGroups } from "@/lib/profile/balances";
import { cancelOutgoingRequest } from "@/lib/friend-requests";
import { balanceTotalsByCurrency } from "@/lib/currency-totals";

// ==========================================
// 🧩 TYPES
// ==========================================

interface UseProfileOptions {
  userId?: string;
}

type FriendshipDirection = "incoming" | "outgoing" | null;

// The one row shape still read straight from a table: the profile's recent activity.
interface RecentExpenseRow {
  id: string;
  name: string;
  amount: number | string;
  created_at: string;
  group_id: string;
  groups: {
    name: string;
    // #112: the activity row formats its amount in the group's own currency.
    currency: string | null;
  } | null;
}

const createDefaultStats = (): ProfileStats => ({
  totalGroups: 0,
  totalExpensesPaid: 0,
  balanceTotals: balanceTotalsByCurrency([]),
});

export function useProfile(options: UseProfileOptions = {}) {
  const { userId: targetUserId } = options;
  const router = useRouter();
  const supabase = createClient();
  const toast = useToast();
  const locale = useLocale();
  const t = useTranslations("toasts");
  // #492: this hook's `t` is the `toasts` namespace, and every other call in it resolves under that
  // prefix. The sentence for this outcome lives under `notifications`, so it needs its own translator
  // rather than a root one - pointing `t` at the root would silently break the other calls here.
  const tNotifications = useTranslations("notifications");

  /* ── Core State ──────────────────────────────────── */
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  // The value is never read: the two setters below are the only use, and the profile it comes from
  // is already rendered from `profile`. Kept as a setter-only binding rather than deleted with the
  // query that feeds it, which is a separate question about that block.
  const [, setCurrentUserName] = useState<string | null>(null);

  /* ── Friend State ────────────────────────────────── */
  const [friendStatus, setFriendStatus] = useState<FriendStatus>("none");
  const [friendshipDirection, setFriendshipDirection] =
    useState<FriendshipDirection>(null);
  const [isProcessing, setIsProcessing] = useState(false);

  /* ── Financial State ─────────────────────────────── */
  const [groups, setGroups] = useState<ProfileGroup[]>([]);
  const [activities, setActivities] = useState<ProfileActivity[]>([]);
  const [stats, setStats] = useState<ProfileStats>(createDefaultStats);

  /* ── Share Modal State ───────────────────────────── */
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);

  /* ── Derived ─────────────────────────────────────── */
  const isOwnProfile = !targetUserId || currentUserId === targetUserId;

  // #402: the share link carries the locale. `/dashboard/profile/<id>` is not a route in this app -
  // the middleware redirects it to the default locale - so an Arabic user's copied link, Web Share
  // payload and QR code all opened in English. Nothing threw and the page resolved, which is why this
  // survived: the share was silently localised wrong rather than broken.
  const profileUrl =
    typeof window !== "undefined" && profile
      ? `${window.location.origin}/${locale}/dashboard/profile/${profile.id}`
      : "";

  /* ── Fetch Data ──────────────────────────────────── */
  const fetchData = useCallback(async () => {
    try {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();
      if (!user || authError) {
        router.replace("/login");
        return;
      }
      setCurrentUserId(user.id);
      const fetchId = targetUserId || user.id;

      if (targetUserId && targetUserId !== user.id) {
        const { data: currentUserProfile } = await supabase
          .from("profiles")
          .select("display_name, full_name, username")
          .eq("id", user.id)
          .single();

        if (currentUserProfile) {
          setCurrentUserName(
            currentUserProfile.display_name ||
              currentUserProfile.full_name ||
              currentUserProfile.username ||
              "Someone"
          );
        }
      }

      const { data: profileData, error: profileError } = await supabase
        .from("profiles")
        .select(
          "id, username, full_name, display_name, avatar_url, bio, created_at, is_public"
        )
        .eq("id", fetchId)
        .single();

      // A row the viewer may not read and a row that does not exist both come back as no row:
      // the `profiles` SELECT policy decides, and nothing in the response says which happened.
      // The code below says "unavailable" for that case and "load-failed" for everything else,
      // so the page can stay honest without the hook putting English copy on screen (#110).
      //
      // #64 adds a third case. When the missing row is the viewer's own, "it may be private, or the
      // account may no longer exist" is simply false: your own row is readable by you
      // (`profiles_select_own`), so a PGRST116 here means the row was never created. That is a
      // different sentence and a different next step, so it gets its own code rather than being
      // folded into "unavailable".
      if (profileError) {
        const code = (profileError as { code?: string }).code;
        const isOwnRow = fetchId === user.id;
        const profileCode =
          code !== "PGRST116"
            ? "load-failed"
            : isOwnRow
              ? "own-profile-missing"
              : "unavailable";
        throw Object.assign(new Error(profileError.message), { profileCode });
      }
      setProfile(profileData as UserProfile);

      if (!targetUserId || targetUserId === user.id) {
        setCurrentUserName(
          profileData.display_name ||
            profileData.full_name ||
            profileData.username ||
            "Someone"
        );
      }

      if (targetUserId && targetUserId !== user.id) {
        const { data: friendshipData } = await supabase
          .from("friendships")
          .select("id, status, requester_id, receiver_id")
          .or(
            `and(requester_id.eq.${user.id},receiver_id.eq.${targetUserId}),and(requester_id.eq.${targetUserId},receiver_id.eq.${user.id})`
          )
          .maybeSingle();

        if (friendshipData) {
          if (friendshipData.status === "accepted") {
            setFriendStatus("friends");
            setFriendshipDirection(null);
          } else {
            setFriendStatus("pending");
            setFriendshipDirection(
              friendshipData.requester_id === user.id
                ? "outgoing"
                : "incoming"
            );
          }
        } else {
          setFriendStatus("none");
          setFriendshipDirection(null);
        }
      }

      const shouldFetchFinancials =
        !targetUserId || targetUserId === user.id;

      const resetFinancialState = () => {
        setGroups([]);
        setActivities([]);
        setStats(createDefaultStats());
      };

      if (shouldFetchFinancials) {
        const uid = user.id;

        // One server reader (#36). The arithmetic that used to live here
        // (paidExp + paidSet - (owedExp + owedSet) over raw expenses, splits and completed
        // settlements) had no currency, so a group holding more than one was summed into one mixed
        // number, and it summed floats in the browser where the server sums numeric. get_dashboard_data
        // computes the number through group_balances, in the group's own currency, and filters
        // group_members.left_at itself, which is also the use-profile half of #122.
        const { data: dashboard, error: dashboardError } = await supabase.rpc("get_dashboard_data");
        if (dashboardError) throw dashboardError;

        const profileGroups = readProfileGroups(
          (dashboard as { groups?: unknown } | null)?.groups
        );

        if (profileGroups.length === 0) {
          resetFinancialState();
        } else {
          // The card is labelled "active groups", and get_dashboard_data also lists a group the user
          // has left while it still holds money for them, so the count is asked for separately.
          const { count: activeGroups } = await supabase
            .from("group_members")
            .select("group_id", { count: "exact", head: true })
            .eq("user_id", uid)
            .is("left_at", null);

          // Not a balance: how much this user has paid in total. Kept as the plain sum it always was.
          const { data: expensesPaid } = await supabase
            .from("expenses")
            .select("amount")
            .eq("paid_by", uid);
          const totalPaid = ((expensesPaid || []) as { amount: number | string }[]).reduce(
            (sum, row) => sum + Number(row.amount),
            0
          );

          setGroups(profileGroups);
          setStats({
            totalGroups: activeGroups ?? profileGroups.length,
            totalExpensesPaid: totalPaid,
            balanceTotals: profileBalances(profileGroups),
          });

          const { data: recentExpenses } = await supabase
            .from("expenses")
            .select(
              "id, name, amount, created_at, group_id, groups:group_id(name, currency)"
            )
            .eq("paid_by", uid)
            .order("created_at", { ascending: false })
            .limit(10);
          const typedRecentExpenses = (recentExpenses || []) as RecentExpenseRow[];

          setActivities(
            typedRecentExpenses.map((e) => ({
              id: e.id,
              name: e.name,
              amount: Number(e.amount),
              created_at: e.created_at,
              group_name: e.groups?.name || "Unknown",
              group_id: e.group_id,
              currency: e.groups?.currency ?? undefined,
              type: "expense" as const,
            }))
          );
        }
      } else {
        resetFinancialState();
      }
    } catch (err) {
      console.error(err);
      const code = (err as { profileCode?: string }).profileCode;
      setError(
        code === "own-profile-missing"
          ? "own-profile-missing"
          : code === "unavailable"
            ? "unavailable"
            : "load-failed"
      );
    } finally {
      setLoading(false);
    }
  }, [targetUserId, supabase, router]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  /* ── Friend Actions ──────────────────────────────── */

  async function handleAddFriend() {
    if (!currentUserId || !profile) {
      router.push("/login");
      return;
    }

    setIsProcessing(true);
    try {
      const { error } = await supabase.rpc("send_friend_request", {
        target_username: profile.username.toLowerCase(),
      });
      if (error) throw error;
      setFriendStatus("pending");
      setFriendshipDirection("outgoing");
    } catch (err) {
      console.error(err);
      toast.error(t("profile.sendRequestFailed"));
    } finally {
      setIsProcessing(false);
    }
  }

  async function handleCancelRequest() {
    if (!currentUserId || !targetUserId) return;

    setIsProcessing(true);
    try {
      // #240 — the write asks for the rows it matched and re-reads the row when it matched none, so a
      // cancel that landed nowhere is never reported as a relationship that no longer exists. The
      // filter is the request the button means: mine, to this person, still pending.
      const outcome = await cancelOutgoingRequest(supabase, currentUserId, targetUserId);

      if (outcome === "refused") {
        // Still pending: the request is exactly where it was, so the cancel failed.
        toast.error(t("profile.cancelRequestFailed"));
        return;
      }

      if (outcome === "no-longer-pending") {
        // Answered or withdrawn elsewhere a moment ago. Say that, and render what the row actually is
        // instead of claiming there is no relationship.
        toast.info(tNotifications("requestNoLongerPending"));
        await fetchData();
        return;
      }

      setFriendStatus("none");
      setFriendshipDirection(null);
    } catch (err) {
      console.error(err);
      toast.error(t("profile.cancelRequestFailed"));
    } finally {
      setIsProcessing(false);
    }
  }

  async function handleAcceptRequest() {
    if (!currentUserId || !targetUserId) return;

    setIsProcessing(true);
    try {
      // #240 — the update reports no error when it matches no row, so the affected rows are asked for.
      // An empty result means no row was pending: most often the request was accepted or declined
      // elsewhere a moment ago. That says nothing about what the row is now, so nothing is claimed; the
      // state is re-read and the header renders whatever is actually there.
      const { data: acceptedRows, error } = await supabase
        .from("friendships")
        .update({ status: "accepted" })
        .eq("requester_id", targetUserId)
        .eq("receiver_id", currentUserId)
        .eq("status", "pending")
        .select("requester_id");

      if (error) throw error;

      if (!acceptedRows?.length) {
        toast.error(t("profile.acceptRefused"));
        await fetchData();
        return;
      }

      setFriendStatus("friends");
      setFriendshipDirection(null);
    } catch (err) {
      console.error(err);
      toast.error(t("profile.acceptFailed"));
    } finally {
      setIsProcessing(false);
    }
  }

  /* ── Navigation ──────────────────────────────────── */

  function handleBack() {
    if (typeof window !== "undefined" && window.history.length > 2) {
      router.back();
    } else {
      router.push("/dashboard");
    }
  }

  return {
    loading,
    error,
    // #64: the missing-row state needs a way to ask again, because the row can appear (the backfill
    // runs, or a second tab creates it) without the page being reloaded.
    refetch: () => {
      // #64 review: clear the previous outcome before asking again, so a retry does not keep showing
      // the old sentence while it runs. It is cleared here rather than at the top of the fetch, so a
      // plain load never wipes an error that the same load is about to report.
      setError(null);
      setLoading(true);
      void fetchData();
    },
    profile,
    currentUserId,
    isOwnProfile,
    profileUrl,
    friendStatus,
    friendshipDirection,
    isProcessing,
    handleAddFriend,
    handleCancelRequest,
    handleAcceptRequest,
    groups,
    activities,
    stats,
    isShareModalOpen,
    openShareModal: () => setIsShareModalOpen(true),
    closeShareModal: () => setIsShareModalOpen(false),
    handleBack,
    navigateToEdit: () => router.push("/dashboard/profile/edit"),
  };
}