"use client";

import { Globe } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { usePathname } from "next/navigation";

const LOCALES = [
  { code: "en", label: "English" },
  { code: "ar", label: "العربية" },
];

// #525: `en` was `text-blue-500`, which measured 3.36:1 on the landing header's page background,
// 3.76:1 on --surface, 3.51:1 on its own hover surface and 3.68:1 on the scrolled header - below the
// 4.5:1 floor for 12px text in every state it appears in. The pair below is measured on the same
// surfaces: blue-700 clears 6.1:1 on the worst of them, and blue-300 clears the dark ones, including
// the dark hover surface where blue-500 itself fell to 4.23:1.
const localeColors: Record<string, string> = {
  en: "text-blue-700 dark:text-blue-300",
  ar: "text-emerald-700 dark:text-emerald-400",
};

export function LanguageSwitcher({ className }: { className?: string }) {
  const locale = useLocale();
  const fullPathname = usePathname();
  const t = useTranslations("languageSwitcher");

  const otherLocale = LOCALES.find((l) => l.code !== locale) ?? LOCALES[1];
  const colorClass = localeColors[locale] ?? "text-text-secondary";

  const parts = fullPathname.split("/");
  parts[1] = otherLocale.code;
  const newPath = parts.join("/") || "/";

  return (
    <a
      href={newPath}
      className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium ${colorClass} hover:bg-surface-2 transition-colors ${className ?? ""}`}
      title={t("switchTo", { language: otherLocale.label })}
      aria-label={t("switchTo", { language: otherLocale.label })}
    >
      <Globe className="h-3.5 w-3.5" />
      {/* #165: the visible text is the language this control switches *to*, so it agrees with the
          accessible name. Showing the current language made a voice-control user say "English"
          on /en and get no match, because the name said "Switch to العربية". */}
      <span>{otherLocale.label}</span>
    </a>
  );
}
