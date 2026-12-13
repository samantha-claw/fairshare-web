import { LegalDocumentView } from "@/components/legal/legal-document";
import { legalContent, type LegalLocale } from "@/lib/legal-content";

// #21 — the footer's Terms link pointed at a route that did not exist.
export default function TermsPage({ params }: { params: { locale: string } }) {
  const locale: LegalLocale = params.locale === "ar" ? "ar" : "en";
  return <LegalDocumentView document={legalContent.terms[locale]} locale={locale} />;
}
