import { FileQuestion } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";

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
export async function generateMetadata() {
  const t = await getTranslations("notFound");
  return {
    title: `${t("title")} · FairShare`,
    description: t("description"),
  };
}

export default async function NotFound() {
  const locale = await getLocale();
  const t = await getTranslations("notFound");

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
