import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

// #27: every route names its own tab. Before this, only privacy and terms set a title, so every
// other page showed the site default from app/[locale]/layout.tsx and two open tabs were
// indistinguishable. The copy lives in the `meta` catalog namespace, so Arabic is not an afterthought
// and the en/ar parity test covers it.
export async function pageMetadata(locale: string, key: string): Promise<Metadata> {
  const t = await getTranslations({ locale, namespace: "meta" });
  return { title: t(key) };
}
