/**
 * #38: `parseFloat` stops at the first character it cannot read, so a typed "12abc" became 12 and
 * "1,50" - a comma decimal, which Arabic and most of Europe type - became 1. Both were accepted
 * silently, and a wrong amount becomes a wrong debt that nobody notices.
 *
 * This reads the whole string or refuses it. The separator may be a point or a comma, with at most
 * two decimals, because that is what the database stores (`numeric(12,2)`). It returns null rather
 * than NaN so a caller has to decide what to tell the user.
 */
export function parseAmountInput(raw: string | null | undefined): number | null {
  const trimmed = (raw ?? "").trim();
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(trimmed)) return null;
  const value = Number(trimmed.replace(",", "."));
  return Number.isFinite(value) ? value : null;
}
