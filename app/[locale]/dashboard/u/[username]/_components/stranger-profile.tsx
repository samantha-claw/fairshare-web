"use client";

// #193: what a reader sees for a profile they cannot read.
//
// It shows the four fields the RPC returns and nothing else - no bio, no balances, no groups, no joined
// date - and it says nothing about why the rest is absent. There is no "private" copy and no lock icon on
// purpose: the page cannot tell a private row from a missing one, so claiming either would be the lie
// #110 removed from the by-id page.
import { useState } from "react";
import { useTranslations } from "next-intl";
import { AtSign, UserPlus, UserX } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Spinner } from "@/components/ui/spinner";
import { createClient } from "@/lib/supabase/client";
import { useStrangerProfile } from "@/hooks/use-stranger-profile";

export function StrangerProfile({ username }: { username: string }) {
  const t = useTranslations("strangerProfile");
  const state = useStrangerProfile(username);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  if (state.status === "loading") {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Spinner className="h-5 w-5" />
      </div>
    );
  }

  // One view for both failures. The text does not say which one happened, because the page does not know.
  if (state.status === "not_found") {
    return (
      <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-center">
        <UserX className="h-8 w-8 text-text-tertiary" aria-hidden="true" />
        <p className="text-sm font-semibold text-text-primary">{t("notFoundTitle")}</p>
        <p className="max-w-xs text-xs text-text-secondary">{t("notFoundBody")}</p>
      </div>
    );
  }

  const profile = state.profile;
  const displayName = profile.display_name?.trim() || profile.username;

  const sendRequest = async () => {
    setSending(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.rpc("send_friend_request", {
        target_username: profile.username.toLowerCase(),
      });
      if (!error) setSent(true);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-md rounded-2xl border border-border bg-surface p-6">
      <div className="flex items-center gap-4">
        <Avatar src={profile.avatar_url ?? undefined} name={displayName} size="lg" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg font-bold text-text-primary">
            <bdi>{displayName}</bdi>
          </p>
          <p className="mt-0.5 flex items-center gap-1 text-sm font-medium text-text-secondary" dir="ltr">
            <AtSign className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <bdi dir="ltr" className="break-all">{profile.username}</bdi>
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={sendRequest}
        disabled={sending || sent}
        className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-text-primary px-4 py-2.5 text-sm font-semibold text-background transition-colors hover:bg-text-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {sending ? <Spinner className="h-4 w-4" /> : <UserPlus className="h-4 w-4" aria-hidden="true" />}
        {sent ? t("requestSent") : sending ? t("sending") : t("addFriend")}
      </button>
    </div>
  );
}
