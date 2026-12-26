/**
 * The two attribute names and the storage key behind the shared money-visibility preference.
 *
 * They live in a module of their own, with no `"use client"`, because the places that need them run on
 * opposite sides of the boundary: the hook that reads and writes the value, the inline script in
 * `app/layout.tsx` that applies a stored "hidden" before first paint, and the stylesheet rule that does
 * the hiding. The layout is server-rendered, so it cannot import a value out of a client module - it
 * would get a client reference rather than the string.
 *
 * One constant per name rather than matching literals is the point. Two literals that happen to match
 * look connected and are not: renaming one leaves the script setting an attribute the stylesheet does
 * not select, and this failure is the wrong way round. The rule matches nothing, every amount stays on
 * screen, and the control still looks like it works - a privacy control that fails open. Both the
 * script and the rule are built from these names, so a rename changes both or fails to build.
 */
export const MONEY_VISIBILITY_STORAGE_KEY = "fairshare.moneyVisible";
export const MONEY_HIDDEN_ATTRIBUTE = "data-money-hidden";
export const MONEY_AMOUNT_ATTRIBUTE = "data-money-amount";

/**
 * The rule that hides every amount while the preference is hidden, built from the attribute names
 * above. `visibility` rather than `display` so hiding an amount does not move the layout; the masked
 * dots are rendered by React once it hydrates, and until then the space is blank - the safe side of
 * the trade.
 */
export function moneyHiddenRule(): string {
  return `html[${MONEY_HIDDEN_ATTRIBUTE}] [${MONEY_AMOUNT_ATTRIBUTE}] { visibility: hidden; }`;
}
