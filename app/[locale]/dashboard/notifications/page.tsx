"use client";

import { useState, useEffect, useRef } from "react";
import { createClient } from "@/lib/supabase/client";
import { Bell, Check, UserPlus, HandCoins, Receipt, Users, Loader2, X } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { ar as arLocale, enUS as enLocale } from "date-fns/locale";
import { motion } from "framer-motion";
import { Link, useRouter } from "@/i18n/navigation";
import { EmptyState, AgentSplitIllustration } from "@/components/ui/empty-states";
import { useTranslations } from "next-intl";
import { useLocale } from "next-intl";
import { useToast } from "@/hooks/use-toast";
import {
  declineSucceeded,
  friendRequestActions,
  indexHasRequest,
  indexIncomingRequests,
  type FriendRequestAction,
} from "@/lib/friend-requests";
import {
  applyRead,
  fetchNotificationWindow,
  markAllNotificationsRead,
  markNotificationRead,
} from "@/lib/notification-reads";

interface Notification {
  id: string;
  user_id: string;
  type: string;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
  actor_id: string | null;
  actor: { display_name: string | null; avatar_url: string | null } | null;
  // #493: the facts the sentence is made of, written by the triggers. `{}` means the row predates
  // #489's migration. The read is `select("*")`, so this is on every row it returns.
  params: Record<string, unknown> | null;
}

// ── Skeleton ────────────────────────────────────────────
function PageSkeleton() {
  return (
    <div className="min-h-screen bg-surface">
      <div className="mx-auto max-w-2xl animate-pulse px-4 py-10 sm:px-6">
        <div className="mb-8 flex items-center gap-4">
          <div className="h-14 w-14 rounded-2xl bg-surface-2" />
          <div className="space-y-2">
            <div className="h-8 w-40 rounded bg-surface-2" />
            <div className="h-4 w-56 rounded bg-surface-2" />
          </div>
        </div>
        {[1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="mb-3 h-24 rounded-2xl bg-surface-2/40" />
        ))}
      </div>
    </div>
  );
}

// ── Get Icon by Type ─────────────────────────────────────
function getIcon(type: string, className = "h-4 w-4") {
  switch (type) {
    case "friend_request":
      return <UserPlus className={`${className} text-blue-500`} />;
    case "settlement":
      return <HandCoins className={`${className} text-amber-700 dark:text-amber-300`} />;
    case "expense":
      return <Receipt className={`${className} text-positive`} />;
    case "group":
      return <Users className={`${className} text-purple-500`} />;
    default:
      return <Bell className={`${className} text-text-secondary`} />;
  }
}

// ── Notification Card ────────────────────────────────────
function NotificationCard({
  notification,
  action,
  responding,
  onMarkAsRead,
  onRespond,
}: {
  notification: Notification;
  action: FriendRequestAction | null;
  responding: boolean;
  onMarkAsRead: (id: string) => void;
  onRespond: (notificationId: string, requestId: string, decision: "accept" | "decline") => void;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const dateLocale = locale === "ar" ? arLocale : enLocale;
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className={`flex items-start gap-4 rounded-2xl border p-4 transition-all ${
        notification.is_read
          ? "border-border bg-surface"
          : "border-border bg-surface"
      }`}
    >
      {/* Icon */}
      <div className="mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-surface-2">
        {getIcon(notification.type)}
      </div>

      {/* Content */}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-text-primary"><bdi>{notification.title}</bdi></p>
        <p className="mt-1 text-sm text-text-secondary line-clamp-2">{notification.message}</p>
        <p className="mt-2 text-xs text-text-tertiary">
          {formatDistanceToNow(new Date(notification.created_at), { addSuffix: true, locale: dateLocale })}
        </p>

        {/* #102 — answer the request where the user sees it */}
        {action?.kind === "respond" && (
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              onClick={() => onRespond(notification.id, action.requestId, "accept")}
              disabled={responding}
              className="inline-flex items-center gap-1.5 rounded-lg bg-text-primary px-3 py-1.5 text-xs font-bold text-surface transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {responding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              {t("notifications.accept")}
            </button>
            <button
              onClick={() => onRespond(notification.id, action.requestId, "decline")}
              disabled={responding}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-bold text-text-secondary transition-colors hover:bg-surface-2 hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-50"
            >
              <X className="h-3.5 w-3.5" />
              {t("notifications.decline")}
            </button>
          </div>
        )}
        {action?.kind === "stale" && (
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-tertiary">
            <span>{t("notifications.requestNoLongerPending")}</span>
            {notification.actor_id && (
              <Link
                href={`/dashboard/profile/${notification.actor_id}`}
                className="font-semibold text-text-primary underline underline-offset-2"
              >
                {t("notifications.viewProfile")}
              </Link>
            )}
          </div>
        )}
      </div>

      {/* Mark as Read Button */}
      {!notification.is_read && (
        <button
          onClick={() => onMarkAsRead(notification.id)}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-text-secondary transition-colors hover:bg-positive-bg hover:text-positive"
          title={t('notifications.markAsRead')}
        >
          <Check className="h-4 w-4" />
        </button>
      )}
    </motion.div>
  );
}

// ── Page ─────────────────────────────────────────────────
export default function NotificationsPage() {
  const router = useRouter();
  const t = useTranslations();
  const supabase = createClient();

  const toast = useToast();
  const tToasts = useTranslations("toasts");

  const [loading, setLoading] = useState(true);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const [unreadCount, setUnreadCount] = useState<number | null>(null);
  const refreshUnread = useRef<(() => Promise<void>) | null>(null);
  // #176 — the realtime notification handler is defined above `refreshPending`, so it reaches it
  // through this ref, the same way it reaches the unread counter.
  const refreshPendingRef = useRef<(() => Promise<Map<string, string> | null>) | null>(null);
  // #102 — sender id → pending request id, so a request notification can be answered in place.
  const [incomingRequests, setIncomingRequests] = useState<Map<string, string>>(new Map());
  // #141 — false until the pending list has actually been read, so an empty index is not read as
  // "no pending rows" and a request that has just arrived is not called stale.
  const [requestsLoaded, setRequestsLoaded] = useState(false);
  const [respondingTo, setRespondingTo] = useState<string | null>(null);
  // #141 — re-entrancy guard. `respondingTo` only disables the buttons on the next render, so clicks
  // that land before it were all sent; this ref is checked and set synchronously.
  const inFlightRequest = useRef<string | null>(null);

  // Fetch user and notifications
  useEffect(() => {
    let cancelled = false;

    async function init() {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError || !user) {
        router.replace("/login");
        return;
      }

      if (cancelled) return;
      setUserId(user.id);

      const { rows, error: windowError } = await fetchNotificationWindow(supabase, user.id);

      if (cancelled) return;

      if (!rows) {
        console.error("Failed to fetch notifications:", windowError);
      } else {
        setNotifications(rows as unknown as Notification[]);
      }

      const pending = await supabase.rpc("get_incoming_friend_requests");
      if (cancelled) return;
      if (pending.error) {
        // Notifications still render; a failed lookup only removes the inline response buttons,
        // and `requestsLoaded` stays false so no card claims a request is gone.
        console.error("Failed to fetch pending friend requests:", pending.error);
      } else {
        setIncomingRequests(indexIncomingRequests(pending.data ?? []));
        setRequestsLoaded(true);
      }

      setLoading(false);
    }

    init();

    return () => {
      cancelled = true;
    };
  }, [supabase, router]);

  // Subscribe to realtime notifications
  useEffect(() => {
    if (!userId) return;

    let active = true;
    let sequence = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fetchUnread = async () => {
      const request = ++sequence;
      const { count, error } = await supabase.from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .eq("is_read", false);
      if (active && request === sequence) {
        setUnreadCount(!error && typeof count === "number" ? count : null);
      }
    };
    const scheduleUnread = () => {
      ++sequence; // Reject counts that were requested before the newest event.
      clearTimeout(timer);
      timer = setTimeout(() => { void fetchUnread(); }, 250);
    };
    refreshUnread.current = fetchUnread;
    void fetchUnread();

    const channel = supabase
      .channel("realtime-notifications-page")
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${userId}`,
        },
        (payload: { new: Notification }) => {
          setNotifications((prev) => [payload.new, ...prev.filter((n) => n.id !== payload.new.id)].slice(0, 50));
          scheduleUnread();
          // #176: a friend request that arrives while this list is open must reach the pending
          // index, or its card renders as "no longer pending" until something else refetches. LEAD
          // ruled option 1: one refetch per friend-request notification, accepted as a per-user
          // request cost. Nothing else is refetched here.
          if (payload.new.type === "friend_request") void refreshPendingRef.current?.();
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` },
        (payload: { new: Notification }) => {
          setNotifications((prev) => prev.map((n) =>
            n.id === payload.new.id ? { ...n, is_read: payload.new.is_read } : n
          ));
          scheduleUnread();
        }
      )
      .subscribe((status: string) => {
        if (status === "SUBSCRIBED") scheduleUnread();
      });

    return () => {
      active = false;
      clearTimeout(timer);
      refreshUnread.current = null;
      supabase.removeChannel(channel);
    };
  }, [userId, supabase]);

  // Keep the inline response buttons honest when a request is answered on another surface.
  useEffect(() => {
    if (!userId) return;

    const channel = supabase
      .channel("realtime-friend-requests-page")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "friendships" },
        async () => {
          const { data, error } = await supabase.rpc("get_incoming_friend_requests");
          if (error) return;
          setIncomingRequests(indexIncomingRequests(data ?? []));
          setRequestsLoaded(true);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId, supabase]);

  // Mark single notification as read
  const markAsRead = async (id: string) => {
    // #240 — only the rows the update matched are marked read, so a write that reached nothing leaves
    // the row unread on screen instead of disagreeing with the server until the next load.
    let markedIds: string[];
    try {
      markedIds = await markNotificationRead(supabase, id);
    } catch (error) {
      console.error("Failed to mark notification as read:", error);
      return;
    }

    if (!markedIds.length) {
      // The row is gone or it is not this user's to read. Nothing is claimed; the count is re-read so
      // the badge shows what the server has.
      void refreshUnread.current?.();
      return;
    }

    setNotifications((prev) => applyRead(prev, markedIds));
    void refreshUnread.current?.();
  };

  // Read the pending list again, and hand it back so a failed call can tell "the request is gone"
  // from "the call failed and the row is still there".
  const refreshPending = async () => {
    const { data, error } = await supabase.rpc("get_incoming_friend_requests");
    if (error) return null;
    const index = indexIncomingRequests(data ?? []);
    setIncomingRequests(index);
    setRequestsLoaded(true);
    return index;
  };

  // #176: keep the ref pointing at the current closure, so the realtime handler above always calls
  // the live version rather than a stale one.
  useEffect(() => {
    refreshPendingRef.current = refreshPending;
  });

  // Accept or decline an incoming request from its notification (#102)
  const respondToRequest = async (
    notificationId: string,
    requestId: string,
    decision: "accept" | "decline"
  ) => {
    if (!userId) return;
    if (inFlightRequest.current === requestId) return;
    inFlightRequest.current = requestId;
    setRespondingTo(notificationId);
    try {
      if (decision === "accept") {
        const { error } = await supabase.rpc("accept_friend_request", { request_id: requestId });
        if (error) {
          // #141 — an accept can fail because the request was answered elsewhere. Say which it was,
          // and let the card correct itself, instead of leaving the buttons on a request that is gone.
          const stillPending = await refreshPending();
          if (stillPending === null || indexHasRequest(stillPending, requestId)) {
            toast.error(tToasts("friends.acceptFailed"));
            return;
          }
          toast.info(t("notifications.requestNoLongerPending"));
        } else {
          toast.success(tToasts("friends.accepted"));
        }
      } else {
        // Same shape as hooks/use-friends.ts: the receiver removes its own pending row.
        // #141 — look at what the delete matched. A zero-row delete means the request was
        // answered on another surface between render and click, so claiming "Request declined."
        // would contradict the card that is about to correct itself.
        const { data: deleted, error } = await supabase
          .from("friendships")
          .delete()
          .eq("id", requestId)
          .eq("receiver_id", userId)
          .eq("status", "pending")
          .select("id");
        if (error) {
          toast.error(tToasts("friends.declineFailed"));
          return;
        }
        if (declineSucceeded(deleted)) {
          toast.success(tToasts("friends.declined"));
        } else {
          toast.info(t("notifications.requestNoLongerPending"));
        }
      }

      await markAsRead(notificationId);
      await refreshPending();
    } catch (err) {
      console.error("Failed to respond to friend request:", err);
      toast.error(tToasts("friends.unexpectedError"));
    } finally {
      inFlightRequest.current = null;
      setRespondingTo(null);
    }
  };

  // Mark all as read
  const markAllAsRead = async () => {
    if (!userId) return;

    // #240 — the rows the bulk update actually matched, not every row on screen. A zero-row result
    // marks nothing and must not say otherwise.
    let markedIds: string[];
    try {
      markedIds = await markAllNotificationsRead(supabase, userId);
    } catch (error) {
      console.error("Failed to mark all notifications as read:", error);
      return;
    }

    if (markedIds.length) setNotifications((prev) => applyRead(prev, markedIds));
    void refreshUnread.current?.();

    // #364 and #367 — the update marks every matching row read on the server, but the ids it returns
    // are capped at the response limit, so the returned set can be a prefix of what it matched. #364
    // decided whether to reconcile by comparing that set against the unread count in state, which is
    // wrong when the realtime channel has dropped and the count is stale-low: a truncated set would
    // pass as complete. This re-reads the window after every bulk mark instead, marked ids or not,
    // so nothing about the screen depends on a number the client was told rather than read.
    const { rows, error: windowError } = await fetchNotificationWindow(supabase, userId);
    if (rows) setNotifications(rows as unknown as Notification[]);
    else console.error("Failed to re-read notifications after a bulk mark:", windowError);
  };

  if (loading) return <PageSkeleton />;

  // #213: when the count query failed we do not know what is unread, so the control stays. Hiding it
  // then removed the only bulk path to an unread row outside the 50-row window, while the action
  // itself would still have reached it. The subtitle stays neutral in that case, so nothing on
  // screen claims a count we could not fetch.
  const hasUnread = unreadCount === null ? true : unreadCount > 0;
  // #141 — newest notification per sender answers the request; the rest are stale.
  const requestActions = friendRequestActions(notifications, incomingRequests, requestsLoaded);

  return (
    <div className="min-h-screen bg-surface md:pb-10">
      <div className="mx-auto max-w-2xl px-4 py-8 sm:px-6">
        {/* ── Back Button & Header ─────────────────────── */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="mb-8"
        >
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-text-primary shadow-lg">
                <Bell className="h-7 w-7 text-surface" />
              </div>
              <div>
                <h1 className="text-3xl font-black tracking-tight text-text-primary sm:text-4xl">
                  {t('notifications.title')}
                </h1>
                <p className="text-sm text-text-secondary">
                  {unreadCount === null
                    ? t('notifications.subtitle')
                    : unreadCount > 0
                      ? t('notifications.unread', { count: unreadCount })
                      : t('notifications.allCaughtUp')}
                </p>
              </div>
            </div>

            {/* Mark All Read Button */}
            {hasUnread && (
              <button
                onClick={markAllAsRead}
                className="flex items-center gap-2 rounded-xl border border-border bg-surface px-4 py-2 text-sm font-medium text-text-secondary transition-all hover:bg-surface-2 hover:text-text-primary"
              >
                <Check className="h-4 w-4" />
                <span className="hidden sm:inline">{t('notifications.markAllRead')}</span>
              </button>
            )}
          </div>
        </motion.div>

        {/* ── Notifications List ────────────────────────── */}
        {notifications.length === 0 ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.2 }}
            className="flex flex-col items-center justify-center py-16"
          >
            <EmptyState
              illustration={<AgentSplitIllustration pose="relaxed" className="h-32 w-32" />}
              title={t('emptyStates.notifications.title')}
              description={t('emptyStates.notifications.description')}
              className="border-none bg-transparent shadow-none"
            />
          </motion.div>
        ) : (
          <div className="space-y-3">
            {notifications.map((notif, index) => (
              <motion.div
                key={notif.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: index * 0.05 }}
              >
                <NotificationCard
                  notification={notif}
                  action={requestActions.get(notif.id) ?? null}
                  responding={respondingTo === notif.id}
                  onMarkAsRead={markAsRead}
                  onRespond={respondToRequest}
                />
              </motion.div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
