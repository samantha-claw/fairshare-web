// Keep monetary tokens LTR; React-PDF mangles the bidi controls in Arabic Intl output.
export function formatPdfLegacyAmount(amount: number, currency: string, locale: string): string {
  return new Intl.NumberFormat(locale === "ar" ? "en-US" : locale, {
    style: "currency", currency: currency || "USD",
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(amount);
}
