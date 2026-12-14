// #21 — one renderer for both legal pages. The copy lives in lib/legal-content.ts, so this file holds
// only presentation: a title, the last-updated line the user specified, the sections, and a way back.
import { Link } from "@/i18n/navigation";
import { LAST_UPDATED, type LegalDocument, type LegalLocale } from "@/lib/legal-content";

/**
 * The approved copy marks a few phrases with `**...**`. The wording stays exactly as approved; this
 * turns those markers into emphasis rather than printing them.
 */
function withEmphasis(text: string) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, index) =>
    part.startsWith("**") && part.endsWith("**") ? (
      <strong key={index} className="font-semibold text-text-primary">
        {part.slice(2, -2)}
      </strong>
    ) : (
      <span key={index}>{part}</span>
    )
  );
}

export function LegalDocumentView({
  document,
  locale,
}: {
  document: LegalDocument;
  locale: LegalLocale;
}) {
  return (
    <main className="min-h-screen bg-surface px-4 py-14 sm:px-6">
      <article className="mx-auto max-w-2xl">
        <Link href="/" className="text-sm font-semibold text-text-primary">
          FairShare
        </Link>
        <h1 className="mt-6 text-3xl font-black tracking-tight text-text-primary sm:text-4xl">
          {document.title}
        </h1>
        <p className="mt-2 text-sm text-text-tertiary">{LAST_UPDATED[locale]}</p>

        {document.intro.map((paragraph, index) => (
          <p key={index} className="mt-6 text-base leading-7 text-text-secondary">
            {withEmphasis(paragraph)}
          </p>
        ))}

        {document.sections.map((section, index) => (
          <section key={index} className="mt-8">
            {section.heading ? (
              <h2 className="text-lg font-bold text-text-primary">{section.heading}</h2>
            ) : null}
            {section.paragraphs.map((paragraph, paragraphIndex) => (
              <p key={paragraphIndex} className="mt-3 text-base leading-7 text-text-secondary">
                {withEmphasis(paragraph)}
              </p>
            ))}
            {section.items.length > 0 ? (
              <ul className="mt-3 list-disc space-y-2 ps-5 text-base leading-7 text-text-secondary">
                {section.items.map((item, itemIndex) => (
                  <li key={itemIndex}>{withEmphasis(item)}</li>
                ))}
              </ul>
            ) : null}
          </section>
        ))}
      </article>
    </main>
  );
}
