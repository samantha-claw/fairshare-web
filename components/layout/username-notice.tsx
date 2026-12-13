"use client";

// #100 — signup can assign a different username than the one typed: a taken name gets a suffix from
// the trigger. The user is told here, once, on the first dashboard load after signup, with a way to
// change it. Pure props, so the comparison can be tested without a session or a database.
import { useEffect, useRef, useState } from "react";
import { takeSignupUsername } from "@/lib/signup-username";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { AtSign, X } from "lucide-react";

interface UsernameNoticeProps {
  /** The username the account actually carries, once the shell has read it. */
  assigned: string | null;
  /** What the person typed at signup, or null when this browser never saw a signup. */
  typed: string | null;
}

export function UsernameNotice({ assigned, typed }: UsernameNoticeProps) {
  const t = useTranslations("usernameNotice");
  const [dismissed, setDismissed] = useState(false);

  // Nothing to say when the browser has no signup to compare against, the row has not loaded yet,
  // or the username is the one that was asked for.
  if (!assigned || !typed || assigned.toLowerCase() === typed.toLowerCase()) return null;
  if (dismissed) return null;

  return (
    <div
      role="status"
      className="mx-4 mt-4 flex items-start gap-3 rounded-2xl border border-border bg-surface-2 p-4 sm:mx-6"
    >
      <span className="mt-0.5 flex h-8 w-8 flex-none items-center justify-center rounded-xl bg-surface">
        <AtSign className="h-4 w-4 text-text-secondary" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-text-primary">
          {t("title", { assigned })}
        </p>
        <p className="mt-1 text-sm text-text-secondary">
          {t("body", { typed })}
        </p>
        <Link
          href="/dashboard/profile/edit"
          className="mt-2 inline-block text-sm font-semibold text-text-primary underline underline-offset-4"
        >
          {t("change")}
        </Link>
      </div>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        aria-label={t("dismiss")}
        className="flex-none rounded-lg p-1 text-text-tertiary transition-colors hover:bg-surface hover:text-text-primary"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

export function AccountUsernameNotice({ userId, assigned }: { userId: string; assigned: string }) {
  const [typed, setTyped] = useState<string | null>(null);
  const consumed = useRef(false);

  useEffect(() => {
    // This component is keyed by user ID. StrictMode replays the effect, but
    // the ref survives that replay, so the second pass cannot erase the notice.
    if (consumed.current) return;
    consumed.current = true;
    setTyped(takeSignupUsername(userId));
  }, [userId]);

  return <UsernameNotice assigned={assigned} typed={typed} />;
}
