/**
 * #503: the one place a locale becomes a direction.
 *
 * `<html dir>` in `app/layout.tsx` and the Radix `DirectionProvider` in `app/[locale]/layout.tsx`
 * have to agree: the first lays out the document, the second is what Radix primitives read, and a
 * primitive that disagrees with the document puts its own content on the wrong side. Two separate
 * `locale === "ar"` expressions would agree today and drift the first time one of them changes.
 */
export type Direction = "rtl" | "ltr";

export function directionFor(locale: string): Direction {
  return locale === "ar" ? "rtl" : "ltr";
}
