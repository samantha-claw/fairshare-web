import { LegalDocumentView } from "@/components/legal/legal-document";
import { legalContent, type LegalLocale } from "@/lib/legal-content";

// #21 — the footer's Privacy link pointed at a route that did not exist.
export default function PrivacyPage({ params }: { params: { locale: string } }) {
  const locale: LegalLocale = params.locale === "ar" ? "ar" : "en";
  return <LegalDocumentView document={legalContent.privacy[locale]} locale={locale} />;
}
