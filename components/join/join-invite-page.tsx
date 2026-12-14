"use client";

// The /join page (#45). Every invite link, QR code and "join a group" empty state in the app points
// here, and until this page existed all of them landed on a 404.
//
// The page owns one decision: is this link usable, and is the visitor signed in?
//   usable link + signed in   -> the existing JoinGroupConfirmModal, which validates the token through
//                                get_group_preview_with_token and joins through join_group_securely
//   usable link + signed out  -> /login?next=<this invite>, the hop hooks/use-auth.ts already reads
//   no token / no group id    -> an "invite link is incomplete" notice, never the legacy direct query
//   wrong shape               -> the same notice, saying the link is not valid
// The modal already owns invalid-token, already-member and success, so nothing about joining is
// reimplemented here.

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { AlertTriangle, Loader2, Users } from "lucide-react";
import { useRouter } from "@/i18n/navigation";
import { createClient } from "@/lib/supabase/client";
import { JoinGroupConfirmModal } from "@/components/modals/join-group-confirm-modal";
import { JOIN_PATH, buildLoginHref, readInvite, type JoinInvite } from "@/lib/join/invite-link";
import { recallInvite, rememberInvite } from "@/lib/join/invite-store";

type PageState = "checking" | "invitee" | "signing_in" | "incomplete" | "invalid";

const GROUPS_PATH = "/dashboard/groups";

/** The centered frame and spinner both the page and its Suspense fallback use. */
export function JoinPageStatus({ message }: { message: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-surface-2 px-4 py-12">
      <div className="flex flex-col items-center gap-3 text-center">
        <Loader2 className="h-8 w-8 animate-spin text-text-primary" />
        <p className="text-sm text-text-secondary">{message}</p>
      </div>
    </div>
  );
}

export function JoinInvitePage() {
  const t = useTranslations("joinPage");
  const router = useRouter();
  const searchParams = useSearchParams();
  const query = searchParams.toString();

  // #34: once the token has left the URL, a reload lands on `?id=<group>` with no token. This tab
  // kept the invite when it stripped the token, so the confirm screen comes back instead of a dead
  // end. The tree renders on the client (useSearchParams bails out of static rendering), so reading
  // the tab's storage here cannot disagree with server markup.
  const invite = useMemo(() => {
    const read = readInvite(new URLSearchParams(query));
    if (read.token || !read.groupId) return read;
    return recallInvite(read.groupId) ?? read;
  }, [query]);
  const groupId = invite.groupId;
  const token = invite.token;
  const usable = invite.problem === null && Boolean(groupId) && Boolean(token);

  const [state, setState] = useState<PageState>(() => {
    if (invite.problem === "incomplete") return "incomplete";
    if (invite.problem === "invalid") return "invalid";
    return "checking";
  });

  // The href this page has already navigated to, so a re-render cannot hop twice.
  const hoppedTo = useRef<string | null>(null);

  // #34: the token comes out of the URL as soon as the page has taken the invite, so it stops
  // travelling in browser history and in any referrer. The invite is kept here, because the confirm
  // modal still needs the token to preview and join; stripping the URL must not break the join.
  const consumed = useRef<JoinInvite | null>(null);
  const stripped = useRef(false);

  // Session is read locally (getSession, not getUser): this is a routing decision, not an
  // authorization one. The modal re-checks the user before the join RPC, and the RPCs enforce
  // membership and the token on the server.
  useEffect(() => {
    if (!usable) return;

    let cancelled = false;
    (async () => {
      // A rejected session read is not evidence that the visitor is signed in. Treat it as signed out
      // and let the login hop decide, rather than leaving the page on the spinner forever.
      let session = null;
      try {
        const supabase = createClient();
        const { data } = await supabase.auth.getSession();
        session = data.session;
      } catch {
        session = null;
      }
      if (cancelled) return;

      if (session) {
        consumed.current = invite;
        setState("invitee");
        return;
      }

      const href = buildLoginHref(invite);
      if (!href) {
        setState("incomplete");
        return;
      }
      // One hop per invite: the router object is not guaranteed to keep its identity between
      // renders, and a second replace would push a second history entry.
      if (hoppedTo.current === href) return;
      hoppedTo.current = href;
      setState("signing_in");
      router.replace(href);
    })();

    return () => {
      cancelled = true;
    };
  }, [usable, invite, router]);

  useEffect(() => {
    if (state !== "invitee" || stripped.current) return;
    const held = consumed.current;
    if (!held?.groupId) return;

    stripped.current = true;
    // Before the token leaves the URL: this tab can still finish the join after a reload.
    rememberInvite(held);
    router.replace(`${JOIN_PATH}?id=${held.groupId}`);
  }, [state, router]);

  const goToGroups = () => router.push(GROUPS_PATH);

  if (state === "checking" || state === "signing_in") {
    return <JoinPageStatus message={t(state === "signing_in" ? "signingIn" : "checking")} />;
  }

  const shown = consumed.current ?? invite;

  if (state === "invitee" && shown?.groupId && shown.token) {
    return (
      // The modal is a bottom sheet on mobile and a centered dialog on desktop, and it blurs the page
      // behind its scrim, so this state keeps a plain surface rather than putting content behind it.
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-surface-2 px-4 py-12">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-surface shadow-sm">
            <Users className="h-6 w-6 text-text-primary" />
          </div>
          <h1 className="text-xl font-bold text-text-primary">{t("title")}</h1>
        </div>
        <JoinGroupConfirmModal
          isOpen
          onClose={goToGroups}
          groupId={shown.groupId}
          token={shown.token}
        />
      </div>
    );
  }

  const incomplete = state === "incomplete";

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface-2 px-4 py-12">
      <div className="w-full max-w-sm rounded-2xl border border-border bg-surface p-6 text-center shadow-sm">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-surface-2">
          <AlertTriangle className="h-6 w-6 text-text-secondary" />
        </div>
        <h1 className="text-lg font-bold text-text-primary">
          {t(incomplete ? "incompleteTitle" : "invalidTitle")}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-text-secondary">
          {t(incomplete ? "incompleteBody" : "invalidBody")}
        </p>
        <button
          type="button"
          onClick={goToGroups}
          className="mt-5 w-full rounded-xl bg-text-primary py-3 text-sm font-semibold text-surface transition-opacity hover:opacity-90"
        >
          {t("backToGroups")}
        </button>
      </div>
    </div>
  );
}

/** Default export for the route: useSearchParams needs a Suspense boundary above it. */
export function JoinRoute() {
  const t = useTranslations("joinPage");
  return (
    <Suspense fallback={<JoinPageStatus message={t("checking")} />}>
      <JoinInvitePage />
    </Suspense>
  );
}
