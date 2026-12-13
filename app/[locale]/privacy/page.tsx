import type { Metadata } from "next";
import { LegalDocumentView } from "@/components/legal/legal-document";
import { legalContent, type LegalLocale } from "@/lib/legal-content";

const documentFor = (locale: string) =>
  legalContent.privacy[locale === "ar" ? "ar" : "en"];

// #21 — the route carries its own title and description, taken from the approved document name, so a
// tab or a search result does not fall back to the site's default title.
export function generateMetadata({ params }: { params: { locale: string } }): Metadata {
  const document = documentFor(params.locale);
  return {
    title: `${document.title} · FairShare`,
    description: document.intro[0] ?? document.title,
  };
}

export default function PrivacyPage({ params }: { params: { locale: string } }) {
  const locale: LegalLocale = params.locale === "ar" ? "ar" : "en";
  return <LegalDocumentView document={documentFor(params.locale)} locale={locale} />;
}
