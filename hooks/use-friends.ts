"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { useEffect, useState, useCallback, useRef } from "react";
import { usePathname, useRouter } from "@/i18n/navigation";
import { currentPathWithSearch, loginHref } from "@/lib/auth/login-href";
import { createClient } from "@/lib/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useTranslations } from "next-intl";
import { declineSucceeded, cancelOutcome, removeOutcome } from "@/lib/friend-requests";
import { validate } from "@/lib/validate";
import { friendSearchSchema } from "@/lib/validations";
import { combineSearchResults, shouldLookupExactUsername } from "@/lib/friend-search";
import type { RealtimeChannel } from "@supabase/supabase-js";
import type {
  Friend,
  PendingRequest,
  OutgoingRequest,
  SearchResultUser,
} from "@/types/friend";

// ==========================================
// ⚙️ LOGIC & STATE
// ==========================================

export function useFriends() {
  const supabase = createClient();
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const t = useTranslations("toasts");
  const tc = useTranslations("confirm");
  const tn = useTranslations("notifications");
  const channelRef = useRef<RealtimeChannel | null>(null);

  /* ── Core State ──────────────────────────────────────── */
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  /* ── Friends ─────────────────────────────────────────── */
  const [friends, setFriends] = useState<Friend[]>([]);
  const [loadingFriends, setLoadingFriends] = useState(false);

  /* ── Pending Incoming Requests ───────────────────────── */
  const [pendingRequests, setPendingRequests] = useState<PendingRequest[]>([]);
  const [loadingPending, setLoadingPending] = useState(false);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [decliningId, setDecliningId] = useState<string | null>(null);

  /* ── Outgoing Requests (for cancel/undo) ─────────────── */
  const [outgoingRequests, setOutgoingRequests] = useState<OutgoingRequest[]>([]);

  /* ── Search State ────────────────────────────────────── */
  const [searchTerm, setSearchTerm] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResultUser[]>([]);
  const [searching, setSearching] = useState(false);
  const [sendingToId, setSendingToId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  /* ── Auth Init ───────────────────────────────────────── */

  useEffect(() => {
    async function init() {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) {
        router.replace(loginHref(currentPathWithSearch(pathname, typeof window === "undefined" ? "" : window.location.search)));
        return;
      }
      setCurrentUserId(session.user.id);
      setLoading(false);
    }
    init();
  }, [supabase, router, pathname]);

  /* ── Fetch Friends ───────────────────────────────────── */

  const fetchFriends = useCallback(async () => {
    setLoadingFriends(true);
    try {
      const { data, error } = await supabase.rpc("get_my_friends");
      if (error) throw error;
      setFriends((data as Friend[]) || []);
    } catch (err) {
      console.error("Failed to load friends:", err);
    } finally {
      setLoadingFriends(false);
    }
  }, [supabase]);

  /* ── Fetch Pending Incoming Requests ─────────────────── */

  const fetchPendingRequests = useCallback(async () => {
    setLoadingPending(true);
    try {
      const { data, error } = await supabase.rpc("get_incoming_friend_requests");
      if (error) throw error;
      setPendingRequests((data as PendingRequest[]) || []);
    } catch (err) {
      console.error("Failed to load pending requests:", err);
    } finally {
      setLoadingPending(false);
    }
  }, [supabase]);

  /* ── Fetch Outgoing Requests ─────────────────────────── */

  const fetchOutgoingRequests = useCallback(async () => {
    if (!currentUserId) return;
    try {
      const { data, error } = await supabase
        .from("friendships")
        .select(
          `id,
           receiver_id,
           created_at,
           receiver_profile:receiver_id(username, display_name, avatar_url)`
        )
        .eq("requester_id", currentUserId)
        .eq("status", "pending");

      if (error) throw error;
      if (data) {
        setOutgoingRequests(
          data.map((row: OutgoingRequestRow) => ({
            request_id: row.id,
            receiver_id: row.receiver_id,
            receiver_username: row.receiver_profile?.username || "",
            receiver_display_name: row.receiver_profile?.display_name || "",
            receiver_avatar_url: row.receiver_profile?.avatar_url || "",
            created_at: row.created_at,
          }))
        );
      }
    } catch (err) {
      console.error("Failed to load outgoing requests:", err);
    }
  }, [supabase, currentUserId]);

  /**
 * #151: the shape the query returns, rather than `any`. Only these fields are read, and naming them
 * is what makes a renamed column a type error instead of a runtime `undefined` on the friends page.
 */
type OutgoingRequestRow = {
  id: string;
  receiver_id: string;
  receiver_profile?: { username?: string | null; display_name?: string | null; avatar_url?: string | null } | null;
  created_at: string;
};

/* ── Load all data when authenticated ────────────────── */

  useEffect(() => {
    if (!currentUserId) return;
    fetchFriends();
    fetchPendingRequests();
    fetchOutgoingRequests();
  }, [currentUserId, fetchFriends, fetchPendingRequests, fetchOutgoingRequests]);

  /* ── Realtime ────────────────────────────────────────── */

  useEffect(() => {
    const channel = supabase
      .channel("friends-realtime")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "friendships" },
        () => {
          fetchFriends();
          fetchPendingRequests();
          fetchOutgoingRequests();
        }
      )
      .subscribe();

    channelRef.current = channel;

    return () => {
      if (channelRef.current) {
        supabase.removeChannel(channelRef.current);
      }
    };
  }, [supabase, fetchFriends, fetchPendingRequests, fetchOutgoingRequests]);

  /* ── Debounced Search ────────────────────────────────── */

  useEffect(() => {
    if (!searchTerm.trim()) {
      setSearchResults([]);
      return;
    }

    const trimmedQuery = searchTerm.trim().toLowerCase();
    const queryValidation = validate(friendSearchSchema, { query: trimmedQuery });
    if (!queryValidation.success) {
      setSearchResults([]);
      return;
    }

    const delay = setTimeout(async () => {
      setSearching(true);
      try {
        // Two lookups, one round trip (#105): the prefix search keeps its is_public filter, and the
        // exact lookup is what finds a private profile whose username was typed in full.
        const prefixQuery = supabase.rpc("search_users_by_username", {
          search_term: trimmedQuery,
        });
        const exactQuery = shouldLookupExactUsername(trimmedQuery)
          ? supabase.rpc("find_user_by_exact_username", {
              _username: trimmedQuery,
            })
          : Promise.resolve({ data: null, error: null });

        const [{ data, error }, exactResult] = await Promise.all([
          prefixQuery,
          exactQuery,
        ]);

        if (exactResult.error) {
          // A failed exact lookup must not take the prefix list down with it.
          console.error("Exact username lookup failed:", exactResult.error);
        }

        if (!error && data) {
          const excludedIds = [
            ...(currentUserId ? [currentUserId] : []),
            ...friends.map((f) => f.friend_id),
          ];

          setSearchResults(
            combineSearchResults(
              exactResult.error
                ? null
                : (exactResult.data as SearchResultUser[] | null),
              data as SearchResultUser[],
              excludedIds
            )
          );
        }
      } catch (err) {
        console.error("Search error:", err);
      } finally {
        setSearching(false);
      }
    }, 400);

    return () => clearTimeout(delay);
  }, [searchTerm, currentUserId, friends, supabase]);

  /* ── Send Friend Request ─────────────────────────────── */

  async function handleSendRequest(targetUsername: string, targetId: string) {
    if (!targetUsername || !targetUsername.trim()) {
      toast.error(t("friends.usernameRequired"));
      return;
    }

    setSendingToId(targetId);
    try {
      const { error } = await supabase.rpc("send_friend_request", {
        target_username: targetUsername.toLowerCase(),
      });

      if (error) {
        toast.error(error.message || t("friends.failedToSend"));
        return;
      }

      toast.success(t("friends.requestSent", { username: targetUsername }));
      await fetchOutgoingRequests();
    } catch {
      toast.error(t("friends.unexpectedError"));
    } finally {
      setSendingToId(null);
    }
  }

  /* ── Cancel Outgoing Request ─────────────────────────── */

  async function handleCancelRequest(requestId: string) {
    setCancellingId(requestId);
    try {
      // #240 — a delete that matches no row comes back with no error, so the affected rows are asked
      // for. Zero rows is not "cancelled": it can be a request the other side accepted a moment ago,
      // or a delete the database refused. The toast used to claim the first of those either way,
      // while a refused row stayed pending and the row disappeared from the list anyway.
      const { data: deleted, error } = await supabase
        .from("friendships")
        .delete()
        .eq("id", requestId)
        .eq("requester_id", currentUserId!)
        .eq("status", "pending")
        .select("id");

      if (error) {
        toast.error(t("friends.cancelFailed"));
        return;
      }

      // Only a zero-row delete needs the second read, and only it can tell a refusal apart from a
      // request that was answered elsewhere.
      let currentStatus: string | null = null;
      if (!deleted?.length) {
        const { data: row, error: readError } = await supabase
          .from("friendships")
          .select("status")
          .eq("id", requestId)
          .maybeSingle();

        if (readError) {
          toast.error(t("friends.cancelFailed"));
          return;
        }
        currentStatus = (row as { status?: string } | null)?.status ?? null;
      }

      const outcome = cancelOutcome(deleted, currentStatus);

      if (outcome === "refused") {
        // The row is still pending: it stays in the list, because it is still an outgoing request.
        toast.error(t("friends.cancelFailed"));
        return;
      }

      setOutgoingRequests((prev) => prev.filter((r) => r.request_id !== requestId));

      if (outcome === "cancelled") {
        toast.success(t("friends.requestCancelled"));
      } else {
        toast.info(tn("requestNoLongerPending"));
      }
    } catch {
      toast.error(t("friends.unexpectedError"));
    } finally {
      setCancellingId(null);
    }
  }

  /* ── Accept Incoming Request ─────────────────────────── */

  async function handleAcceptRequest(requestId: string) {
    setAcceptingId(requestId);
    try {
      const { error } = await supabase.rpc("accept_friend_request", {
        request_id: requestId,
      });
      if (error) {
        toast.error(error.message || t("friends.acceptFailed"));
        return;
      }

      setPendingRequests((prev) => prev.filter((r) => r.request_id !== requestId));
      await fetchFriends();
      toast.success(t("friends.accepted"));
    } catch {
      toast.error(t("friends.unexpectedError"));
    } finally {
      setAcceptingId(null);
    }
  }

  /* ── Decline Incoming Request ────────────────────────── */

  /**
   * ════════════════════════════════════════════════════════
   * FIX: Changed from .update({ status: "declined" }) to
   * .delete() — matching the working pattern in use-profile.ts.
   *
   * The old approach failed because:
   *   1. RLS policy may not allow the receiver to UPDATE
   *      a friendship row (only the requester "owns" it).
   *   2. The "declined" status may not exist as a valid
   *      enum/check value on the status column.
   *
   * The new approach:
   *   - Uses .delete() to remove the row entirely.
   *   - Filters by BOTH the friendship row ID AND
   *     receiver_id = currentUserId for RLS safety.
   *   - Adds status = "pending" guard so we only delete
   *     pending requests (never accepted friendships).
   * ════════════════════════════════════════════════════════
   */
  async function handleDeclineRequest(requestId: string) {
    if (!currentUserId) return;

    setDecliningId(requestId);
    try {
      const { data: deleted, error } = await supabase
        .from("friendships")
        .delete()
        .eq("id", requestId)
        .eq("receiver_id", currentUserId)
        .eq("status", "pending")
        .select("id");

      if (error) throw error;

      setPendingRequests((prev) => prev.filter((r) => r.request_id !== requestId));
      if (declineSucceeded(deleted)) {
        toast.success(t("friends.declined"));
      } else {
        toast.info(tn("requestNoLongerPending"));
        void fetchFriends();
      }
    } catch (err) {
      console.error("Failed to decline request:", err);
      toast.error(t("friends.declineFailed"));
    } finally {
      setDecliningId(null);
    }
  }

  /* ── Remove Friend ───────────────────────────────────── */

  async function handleRemoveFriend(friend: Friend) {
    const friendId = friend.friend_id;
    // #438: the confirm names the account. Two connections can share a display name, and this is the
    // only place the user sees what the destructive button is about to remove.
    // #497: `@` is a neutral character, so inside an Arabic sentence it takes the paragraph's
    // direction and lands after the handle ("etuw@"). U+2066 / U+2069 isolate it as a left-to-right
    // run, which is the job `<bdi dir="ltr">` does in JSX; the confirm title is a plain string, so it
    // has to be the control characters.
    const confirmed = await toast.confirm(
      t("friends.removeConfirmTitle", { name: `\u2066@${friend.friend_username}\u2069` }),
      {
        confirmLabel: tc("remove"),
        cancelLabel: tc("cancel")
      }
    );
    if (!confirmed) return;

    try {
      // #240 — the delete's affected rows are asked for. Zero rows is either a friendship that was
      // already gone, which is the end state the user asked for, or a delete the database refused,
      // where the friendship came back on the next reload after "Friend removed".
      const { data: deleted, error } = await supabase
        .from("friendships")
        .delete()
        .or(
          `and(requester_id.eq.${currentUserId},receiver_id.eq.${friendId}),and(requester_id.eq.${friendId},receiver_id.eq.${currentUserId})`
        )
        .eq("status", "accepted")
        .select("id");

      if (error) throw error;

      let remaining: unknown[] | null = null;
      if (!deleted?.length) {
        const { data: stillThere, error: readError } = await supabase
          .from("friendships")
          .select("id")
          .or(
            `and(requester_id.eq.${currentUserId},receiver_id.eq.${friendId}),and(requester_id.eq.${friendId},receiver_id.eq.${currentUserId})`
          )
          .eq("status", "accepted");

        if (readError) throw readError;
        remaining = stillThere;
      }

      if (removeOutcome(deleted, remaining) === "refused") {
        // The friendship is still there: leave it in the list rather than removing a row the
        // database kept.
        toast.error(t("friends.removeFailed"));
        return;
      }

      setFriends((prev) => prev.filter((f) => f.friend_id !== friendId));
      toast.success(t("friends.removed"));
    } catch {
      toast.error(t("friends.removeFailed"));
    }
  }

  /* ── Helpers ─────────────────────────────────────────── */

  function isOutgoingPending(userId: string): boolean {
    return outgoingRequests.some((r) => r.receiver_id === userId);
  }

  function getOutgoingRequestId(userId: string): string | null {
    return outgoingRequests.find((r) => r.receiver_id === userId)?.request_id || null;
  }

  function clearSearch() {
    setSearchTerm("");
    setSearchResults([]);
  }

  /* ── Return ──────────────────────────────────────────── */

  return {
    // Core
    loading,
    currentUserId,

    // Friends
    friends,
    loadingFriends,
    handleRemoveFriend,

    // Incoming Requests
    pendingRequests,
    loadingPending,
    acceptingId,
    decliningId,
    handleAcceptRequest,
    handleDeclineRequest,

    // Outgoing Requests
    outgoingRequests,
    cancellingId,
    handleCancelRequest,

    // Search
    searchTerm,
    setSearchTerm,
    searchResults,
    searching,
    sendingToId,
    handleSendRequest,
    isOutgoingPending,
    getOutgoingRequestId,
    clearSearch,

    // Navigation
    navigateToDashboard: () => router.push("/dashboard"),
  };
}