import { FileQuestion } from "lucide-react";
import { headers } from "next/headers";
import { getLocale, getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { GROUP_NOT_FOUND_HEADER, notFoundVariant } from "@/lib/group-404";

// #23: a missing page rendered Next's built-in 404, which is English-only and offers no way back,
// so an Arabic visitor got English text with no route home. This boundary resolves the request's
// locale the same way the rest of the app does, and the link home goes through next-intl's Link so
// it stays in that locale. It sits at the root rather than inside [locale] because a nested
// not-found boundary in Next 14 answers 200 for a missing page, and a 404 that reports success is
// worse than the English copy this replaces.
// #162: the boundary rendered the layout's title, "FairShare" / "فير شير", with no description, so a
// missing page told a reader and a crawler nothing about what happened. This asks the same catalog the
// body does, in the request's locale, so the title says "Page not found" in English and "الصفحة غير
// موجودة" in Arabic. Whether Next 14 honours a metadata/generateMetadata export in a root
// `not-found.tsx` is what the served response decides - if the title does not change, this export is a
// no-op and comes back out rather than staying as decoration.
// #460: a malformed group id is answered by middleware as a 404, and on this Next version that means
// this boundary renders, not the route the rewrite named. So the group card has to live here, chosen
// by the mark middleware leaves on the request - otherwise a bad group URL sends a reader to the
// marketing home page instead of back to their groups.
/**
 * Which card this request gets.
 *
 * `headers()` throws outside a request scope - a test that renders this boundary directly, for one -
 * and there is no marker to read there, so the generic card is the only honest answer. It is also the
 * answer whenever the header is absent, empty, or anything but the marker value.
 */
function markedAsGroup(): boolean {
  try {
    return notFoundVariant(headers().get(GROUP_NOT_FOUND_HEADER)) === "group";
  } catch {
    return false;
  }
}

export async function generateMetadata() {
  // #460 — the title has to name the card the body renders. A title saying "Page not found" over a
  // group card is the same kind of mismatch this file keeps collecting, and it is also the only
  // rendered fact a wire check can assert without tripping over the message catalogue in the payload.
  const variant = markedAsGroup() ? "group" : "page";
  const t = await getTranslations(variant === "group" ? "groups" : "notFound");
  return variant === "group"
    ? { title: `${t("groupNotFound")} · FairShare`, description: t("groupNotFound") }
    : { title: `${t("title")} · FairShare`, description: t("description") };
}

export default async function NotFound() {
  const locale = await getLocale();
  const variant = markedAsGroup() ? "group" : "page";
  const t = await getTranslations(variant === "group" ? "groups" : "notFound");

  if (variant === "group") {
    return (
      <div lang={locale} className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background p-8 text-center">
        <FileQuestion className="h-12 w-12 text-text-tertiary" aria-hidden />
        <h1 className="text-xl font-bold text-text-primary">{t("groupNotFound")}</h1>
        {/* #160 — a link, not a history-back button, so the way out of a dead group URL is a URL a
            user can share or open in a new tab, and the label says where it goes. */}
        <Link
          href="/dashboard/groups"
          className="mt-2 rounded-xl border border-border bg-surface px-5 py-2.5 text-sm font-semibold text-text-primary transition-colors hover:bg-surface-2"
        >
          {t("backToGroups")}
        </Link>
      </div>
    );
  }

  return (
    <div lang={locale} className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background p-8 text-center">
      <FileQuestion className="h-12 w-12 text-text-tertiary" aria-hidden />
      <h1 className="text-xl font-bold text-text-primary">{t("title")}</h1>
      <p className="max-w-xs text-sm text-text-secondary">{t("description")}</p>
      <Link
        href="/"
        className="mt-2 rounded-xl border border-border bg-surface px-5 py-2.5 text-sm font-semibold text-text-primary transition-colors hover:bg-surface-2"
      >
        {t("backHome")}
      </Link>
    </div>
  );
}
