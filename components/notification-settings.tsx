"use client";

import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Bell, BellOff, CheckCircle2, AlertCircle, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  isPushSupported,
  getPermissionState,
  subscribeToPush,
  unsubscribeFromPush,
  getCurrentSubscription,
  showTestNotification,
} from "@/lib/push-notifications";
import { createClient } from "@/lib/supabase/client";
import {
  readSubscriptionChanged,
  reconcileRotatedSubscription,
  removeSubscription,
  storeSubscription,
} from "@/lib/push-subscription-sync";

/**
 * #240, [UI]'s finding: a success line may fade, because the state it describes is on the screen.
 * A failure may not: when the server refused the delete the toggle stays where the server is, and the
 * sentence explaining that disagreement is the only thing telling the user the two sides differ.
 * Exported so a test can pin the rule; jsdom keeps the exiting node in the DOM, so a timer assertion
 * on the message would pass either way.
 */
export function messageFades(message: { type: "success" | "error" } | null): boolean {
  return message?.type === "success";
}

/**
 * #240: where the toggle starts, from the two sources of truth.
 *
 * The browser knows what this browser subscribed to; the server knows what it will push to. They
 * disagree exactly when a delete was refused, and the screen used to trust the browser alone - so a
 * reload after a refusal showed "off" while the row was still there and still being pushed to.
 *
 * `serverEndpoints` is null when the read failed, and a failed read must not invent either answer:
 * that case falls back to the browser, which is what the component did before this existed.
 */
export function initialStateFor(input: {
  browserEndpoint: string | null;
  serverEndpoints: string[] | null;
}): { subscribed: boolean; unsyncedEndpoint: string | null } {
  const { browserEndpoint, serverEndpoints } = input;

  if (serverEndpoints === null) {
    return { subscribed: Boolean(browserEndpoint), unsyncedEndpoint: null };
  }

  if (browserEndpoint) {
    // This browser's own row: on when the server will push to it. If it is missing, the app is not
    // registered for this device and turning the toggle on re-registers it.
    return { subscribed: serverEndpoints.includes(browserEndpoint), unsyncedEndpoint: null };
  }

  // No browser subscription but the server still holds rows: the browser really did unsubscribe and
  // the row survived, so the account is still registered. The toggle says on, and the endpoint is
  // remembered so turning it off deletes the row rather than starting from nothing.
  return {
    subscribed: serverEndpoints.length > 0,
    unsyncedEndpoint: serverEndpoints.length > 0 ? serverEndpoints[0] : null,
  };
}

export function NotificationSettings() {
  const t = useTranslations("notificationSettings");
  const [supported, setSupported] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission>("default");
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  // #240, [UI]'s finding: an endpoint whose server row a refused delete left behind. The browser
  // unsubscribed, the row survived, so the toggle keeps saying on and the next attempt deletes this
  // endpoint instead of starting over from a browser that no longer has a subscription.
  const [unsyncedEndpoint, setUnsyncedEndpoint] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    setSupported(isPushSupported());
    setPermission(getPermissionState());

    (async () => {
      // #240: the browser's subscription and the server's row, both read before the toggle is shown.
      // Neither read is allowed to throw out of here: a failed one is `null`, and `initialStateFor`
      // treats that as "fall back to the other source" rather than guessing.
      let browserEndpoint: string | null = null;
      try {
        const current = await getCurrentSubscription();
        browserEndpoint = current?.endpoint ?? null;
      } catch (err) {
        console.error("Error checking push subscription:", err);
      }

      let serverEndpoints: string[] | null = null;
      try {
        const supabase = createClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (user) {
          const { data, error } = await supabase
            .from("push_subscriptions")
            .select("endpoint")
            .eq("user_id", user.id);
          if (error) throw error;
          serverEndpoints = ((data ?? []) as { endpoint?: string | null }[])
            .map((row) => row.endpoint)
            .filter((endpoint): endpoint is string => Boolean(endpoint));
        }
      } catch (err) {
        console.error("Error reading push subscriptions:", err);
        serverEndpoints = null;
      }

      if (!mounted) return;
      const initial = initialStateFor({ browserEndpoint, serverEndpoints });
      setSubscribed(initial.subscribed);
      setUnsyncedEndpoint(initial.unsyncedEndpoint);
    })();

    return () => {
      mounted = false;
    };
  }, []);

  // #46 piece-2 — the browser can rotate a push subscription whenever it decides the old one is
  // compromised, and the user never sees a prompt. The service worker re-subscribes and posts the
  // change; with nothing listening, the row kept the endpoint the browser had just dropped, so every
  // later push went nowhere and the toggle went on saying on.
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    const container = navigator.serviceWorker;
    if (!container || typeof container.addEventListener !== "function") return;

    async function onMessage(event: MessageEvent) {
      const changed = readSubscriptionChanged(event.data);
      if (!changed) return;
      try {
        // The browser is the source of truth, not the message: the row written is the subscription
        // the PushManager actually holds now. The message only says which row to retire.
        const current = await getCurrentSubscription();
        const result = await reconcileRotatedSubscription(current, changed.previousEndpoint);
        if (result === "synced") {
          setSubscribed(true);
          setUnsyncedEndpoint(null);
        }
        if (result === "cleared") {
          setSubscribed(false);
          setUnsyncedEndpoint(null);
        }
      } catch (err) {
        // A failed sync must not take the settings page down: the listener runs outside any render,
        // and an exception here would surface as an unhandled rejection nobody sees.
        console.error("[Push] reconciling a rotated subscription failed:", err);
      }
    }

    container.addEventListener("message", onMessage);
    return () => container.removeEventListener("message", onMessage);
  }, []);

  async function handleToggle() {
    if (loading) return;
    setLoading(true);
    setMessage(null);

    try {
      if (subscribed) {
        // Unsubscribe
        const currentSubscription = await getCurrentSubscription();
        // An earlier attempt may already have unsubscribed the browser and had its server delete
        // refused. That endpoint is remembered, so this attempt finishes that job rather than
        // finding no subscription and giving up.
        const endpoint = currentSubscription?.endpoint ?? unsyncedEndpoint;

        if (!currentSubscription && !endpoint) {
          setMessage({ type: "error", text: t("errorDisable") });
          return;
        }

        if (currentSubscription) {
          const browserUnsubscribed = await unsubscribeFromPush();
          if (!browserUnsubscribed) {
            setMessage({ type: "error", text: t("errorDisable") });
            return;
          }
        }

        try {
          await removeSubscriptionFromServer(endpoint);
          setUnsyncedEndpoint(null);
          setSubscribed(false);
          setMessage({ type: "success", text: t("disabled") });
        } catch (err) {
          console.error("[Push] remove from server failed:", err);
          // The row survived on the server, so notifications are still on there. The toggle keeps
          // saying on, because that is where the server is; the error line below explains it and
          // stays until the next action.
          setUnsyncedEndpoint(endpoint);
          setMessage({ type: "error", text: t("errorDisable") });
        }
      } else {
        // Subscribe
        const subscription = await subscribeToPush();
        if (subscription) {
          try {
            await saveSubscriptionToServer(subscription);
            setSubscribed(true);
            setPermission("granted");
            setMessage({ type: "success", text: t("enabled") });
            // Test notification
            setTimeout(() => showTestNotification(), 500);
          } catch (err) {
            console.error("[Push] save to server failed:", err);
            try {
              await subscription.unsubscribe();
            } catch (unsubscribeError) {
              console.error("[Push] rollback unsubscribe failed:", unsubscribeError);
            }
            setSubscribed(false);
            setMessage({ type: "error", text: t("errorEnable") });
          }
        } else {
          setMessage({ type: "error", text: t("errorEnable") });
        }
      }
    } catch (err) {
      console.error(err);
      setMessage({ type: "error", text: t("errorGeneric") });
    } finally {
      setLoading(false);
      // A success line can fade, because the state it describes is on the screen. A failure can
      // leave the toggle where the server is, and the sentence explaining that disagreement must
      // not disappear after four seconds while the state it explains is still there.
      setTimeout(
        () => setMessage((current) => (messageFades(current) ? null : current)),
        4000
      );
    }
  }

  async function saveSubscriptionToServer(subscription: PushSubscription) {
    await storeSubscription(subscription);
  }

  async function removeSubscriptionFromServer(endpoint: string | null) {
    if (!endpoint) throw new Error("Missing push subscription endpoint");
    await removeSubscription(endpoint);
  }

  if (!supported) {
    return (
      <div className="rounded-xl border border-border bg-surface-2/50 p-4">
        <div className="flex items-center gap-3">
          <BellOff className="h-5 w-5 text-text-tertiary" />
          <div>
            <p className="text-sm font-medium text-text-primary">{t("notSupportedTitle")}</p>
            <p className="text-xs text-text-secondary">{t("notSupportedDesc")}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between rounded-xl border border-border bg-surface p-4">
        <div className="flex items-center gap-3 flex-1 min-w-0">
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
              subscribed ? "bg-blue-500/10" : "bg-surface-2"
            }`}
          >
            {subscribed ? (
              <Bell className="h-5 w-5 text-blue-500" />
            ) : (
              <BellOff className="h-5 w-5 text-text-tertiary" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-text-primary">
              {t("title")}
            </p>
            <p className="text-xs text-text-secondary mt-0.5">
              {subscribed
                ? t("activeSubtitle")
                : permission === "denied"
                ? t("blockedSubtitle")
                : t("inactiveSubtitle")}
            </p>
          </div>
        </div>

        <button
          onClick={handleToggle}
          disabled={loading || permission === "denied"}
          className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${
            subscribed ? "bg-blue-500" : "bg-surface-2"
          } ${permission === "denied" ? "opacity-50 cursor-not-allowed" : ""}`}
          aria-label={subscribed ? t("disableAria") : t("enableAria")}
        >
          {loading ? (
            <Loader2 className="absolute inset-0 m-auto h-4 w-4 animate-spin text-white" />
          ) : (
            <motion.span
              layout
              className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow-md ${
                subscribed ? "right-0.5" : "left-0.5"
              }`}
            />
          )}
        </button>
      </div>

      {/* Status message */}
      <AnimatePresence>
        {message && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs ${
              message.type === "success"
                ? "bg-positive/10 text-positive"
                : "bg-negative/10 text-negative"
            }`}
          >
            {message.type === "success" ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : (
              <AlertCircle className="h-3.5 w-3.5" />
            )}
            <span>{message.text}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Permission denied hint */}
      {permission === "denied" && (
        <p className="text-xs text-text-tertiary px-1">
          {t("deniedHint")}
        </p>
      )}
    </div>
  );
}
