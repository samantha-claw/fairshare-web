import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";

// #460 — the page middleware rewrites a malformed group id to, carrying a real 404 status. The
// screen is #160's card: the same two strings and the same way out, so a visitor who mistyped an id
// sees the same thing whether the browser decided it or the middleware did.
//
// A route rather than a not-found boundary because on Next 14 a nested boundary inside [locale]
// answers 200 for a missing page - the note in app/not-found.tsx, and the reason that file sits at
// the root. The status here comes from the rewrite in middleware.ts, not from this page.
export default async function GroupNotFoundPage() {
  const t = await getTranslations("groups");

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface-2">
      <div className="rounded-2xl bg-surface p-8 text-center shadow-lg">
        <h2 className="text-xl font-semibold text-negative">{t("groupNotFound")}</h2>
        {/* #160 — a link, not a history-back button, so the way out of a dead group URL is a URL a
            user can share or open in a new tab, and the label says where it goes. */}
        <Link
          href="/dashboard/groups"
          className="mt-4 inline-block text-text-primary hover:underline"
        >
          {t("backToGroups")}
        </Link>
      </div>
    </div>
  );
}
