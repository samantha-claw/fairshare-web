// #593: a block's direction has to come from the text it holds, but `dir="auto"` cannot see through
// the `<bdi>` that wraps the description - a `bdi` carries its own auto directionality, so the
// paragraph is left with no strong character to read and falls back to LTR. On the Arabic page that
// put every native Arabic description left-aligned. The direction is therefore computed here from the
// first strong character and set explicitly, with the `bdi` left where it is: the isolation is what
// keeps a Latin run's bracket at the right end (#587), and removing it to please `dir="auto"` would
// trade one bidi defect for another.

/** Strong right-to-left: Hebrew, Arabic, Syriac, Thaana, NKo and the presentation forms. */
const STRONG_RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
/** Strong left-to-right: the Latin, Greek and Cyrillic blocks, which is what this app writes in. */
const STRONG_LTR = /[A-Za-z\u00C0-\u024F\u0370-\u03FF\u0400-\u04FF]/;

/**
 * Whether `text` holds a strong right-to-left character *anywhere*, not only as its first strong one.
 *
 * #659: `firstStrongDirection` answers "which way does this run start", which is the right question
 * for a paragraph and the wrong one for a truncated name. `[E2E] UI check عربي` starts in Latin and is
 * still an Arabic-containing name: laid out by its first strong character it put its first character at
 * one edge of the header and its cut at the other, and an Arabic reader met the dots before the name.
 * This answers the question the heading actually asks - does this string contain Arabic - and it is
 * half of the mixed test: the run takes the block's direction only when `hasStrongLtr` is also true.
 *
 * Reads the one `STRONG_RTL` range, so the two functions cannot drift apart.
 */
export function hasStrongRtl(text: string | null | undefined): boolean {
  if (!text) return false;
  return STRONG_RTL.test(text);
}

/**
 * Whether `text` holds a strong left-to-right character *anywhere*.
 *
 * #659, the other half of the mixed test (LEAD seq 1979). The pair exists because the defect is not
 * "contains RTL" - it is "contains both". A run in a single script lays out by its own first strong
 * character and its cut lands where its own reader finishes, which is already correct; only a run
 * whose two scripts disagree about which end is the end needs the block to decide. Reads the one
 * `STRONG_LTR` range, the same range `firstStrongDirection` uses, so the two cannot drift apart.
 */
export function hasStrongLtr(text: string | null | undefined): boolean {
  if (!text) return false;
  return STRONG_LTR.test(text);
}

/**
 * The direction a block should take from `text`, or `null` when it holds no strong character and so
 * has no opinion - a description of "2026" should inherit the page rather than force a direction.
 */
export function firstStrongDirection(text: string | null | undefined): "rtl" | "ltr" | null {
  if (!text) return null;
  for (const character of text) {
    if (STRONG_RTL.test(character)) return "rtl";
    if (STRONG_LTR.test(character)) return "ltr";
  }
  return null;
}
