// #181: one digit convention for the whole app.
//
// The Arabic locale used to be `ar-SA` in some components and a bare `ar` in others, so one screen could
// show `١٢٬٣٤٥` beside `12,345` - two conventions for the same number, side by side. The app's answer is
// Latin digits everywhere: the language and the month names stay Arabic, the numerals do not.
//
// `ar-u-nu-latn` is the Arabic locale with the Latin numbering system forced. It keeps `مارس` for March
// and prints `5 مارس 2026` rather than `٥ مارس ٢٠٢٦`, which is what a bare `ar` already did for the
// surfaces that happened to use it.
//
// Use this rather than a literal. A literal is what produced three conventions in the first place.
export const ARABIC_LATIN_DIGITS = "ar-u-nu-latn";

/**
 * The locale to format a number or a date with, for an app locale.
 *
 * `english` is the caller's English convention, because the app is not uniform there either: most
 * surfaces format English dates as `en-US`, and the activity page uses `en-GB`. Passing it in keeps this
 * change to the Arabic side instead of quietly reordering English dates.
 */
export function digitLocale(locale: string, english = "en-US"): string {
  return locale === "ar" ? ARABIC_LATIN_DIGITS : english;
}
