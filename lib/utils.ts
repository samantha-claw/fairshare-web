// ==========================================
// 📦 IMPORTS
// ==========================================
import { clsx, type ClassValue } from "clsx";
import {
  MoneyError,
  currencyExponent,
  formatMoney,
  isSupportedCurrency,
  toMinorUnits,
} from "@/lib/money";

// ==========================================
// ⚙️ LOGIC
// ==========================================

/** Class name utility for conditional classes */
export function cn(...inputs: ClassValue[]) {
  return clsx(inputs);
}

export function formatCurrency(amount: number, currency = "USD", locale = "en-US"): string {
  // #39: a stored row can carry any three letters, and Intl throws a RangeError on a code that is
  // not ISO 4217 - which took out the dashboard, the group page and the PDF for every member of that
  // group. The schema now refuses such a code, and this keeps an older row from breaking a page.
  // The check is the allow-list rather than a try/catch, because Intl does not throw for a
  // well-formed but unknown code: "ABC" formats as "ABC 5.00" instead of failing. An unknown code
  // should read as the default currency, not as a currency that does not exist.
  const code = isSupportedCurrency(currency) ? currency.trim().toUpperCase() : "USD";

  // A non-finite amount is a bug upstream - an average over zero expenses, a parse that produced
  // NaN - and toMinorUnits refuses it rather than formatting nonsense. Rendering a dash keeps one
  // bad number from taking out the page it appears on, which is what throwing here would do.
  if (!Number.isFinite(amount)) return "\u2014";

  // #112 slice 1: the digits come from the currency, not from a hardcoded two. JPY has no minor
  // unit and KWD has three, and formatting both with two decimals printed amounts that cannot
  // exist. lib/money owns the exponent, so the display goes through it.
  try {
    return formatMoney(toMinorUnits(amount, code), code, locale);
  } catch (error) {
    if (!(error instanceof MoneyError) || error.code !== "invalid_amount") throw error;
    // A computed amount - a sum, an average, a chart tick - can carry more precision than the
    // currency has. Display has to render something, so it rounds once, here, to the currency's own
    // exponent. Slice 2 of #112 moves those call sites to minor units and this branch goes away.
    return formatMoney(toMinorUnits(amount.toFixed(currencyExponent(code)), code), code, locale);
  }
}

/**
 * Extract up to two initials from a name, by code point rather than UTF-16 unit, so an emoji or an
 * Arabic letter is one glyph instead of half a surrogate pair.
 *
 * One word keeps its first two code points ("Mustafa" -> "MU"); more than one word takes the first
 * code point of the first and of the last word ("Sara bint Ahmad" -> "SA"). Whitespace-only names
 * give the placeholder rather than an invisible avatar.
 */
export function getInitials(name: string): string {
  const clean = (name ?? "").trim();
  if (!clean) return "?";
  const words = clean.split(/\s+/).filter(Boolean);
  const first = Array.from(words[0])[0] ?? "";
  const second =
    words.length > 1
      ? Array.from(words[words.length - 1])[0] ?? ""
      : Array.from(words[0])[1] ?? "";
  return Array.from((first + second).toUpperCase()).slice(0, 2).join("") || "?";
}

/** Deterministic gradient class from a string */
const AVATAR_GRADIENTS = [
  "bg-gradient-to-br from-blue-400 to-blue-600",
  "bg-gradient-to-br from-emerald-400 to-emerald-600",
  "bg-gradient-to-br from-purple-400 to-purple-600",
  "bg-gradient-to-br from-pink-400 to-pink-600",
  "bg-gradient-to-br from-indigo-400 to-indigo-600",
  "bg-gradient-to-br from-teal-400 to-teal-600",
  "bg-gradient-to-br from-amber-400 to-amber-600",
  "bg-gradient-to-br from-cyan-400 to-cyan-600",
  "bg-gradient-to-br from-rose-400 to-rose-600",
  "bg-gradient-to-br from-violet-400 to-violet-600",
] as const;

export function getAvatarGradient(identifier: string): string {
  let hash = 0;
  for (let i = 0; i < identifier.length; i++) {
    hash = identifier.charCodeAt(i) + ((hash << 5) - hash);
  }
  return AVATAR_GRADIENTS[Math.abs(hash) % AVATAR_GRADIENTS.length];
}

/** Human-friendly relative time */
export function getRelativeTime(dateStr: string, locale = "en"): string {
  const diffMs = Date.now() - new Date(dateStr).getTime();
  const minutes = Math.floor(diffMs / 60_000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (minutes < 1) return locale === "ar" ? "الآن" : "Just now";
  if (minutes < 60) return locale === "ar" ? `منذ ${minutes}د` : `${minutes}m ago`;
  if (hours < 24) return locale === "ar" ? `منذ ${hours}س` : `${hours}h ago`;
  if (days < 7) return locale === "ar" ? `منذ ${days}ي` : `${days}d ago`;
  return new Date(dateStr).toLocaleDateString(locale === "ar" ? "ar-SA" : "en-US", {
    month: "short",
    day: "numeric",
  });
}

/** Format currency with sign for display */
export function formatSignedCurrency(
  amount: number,
  currency = "USD",
  locale = "en-US"
): { text: string; sign: "+" | "−" | ""; colorClass: string } {
  // #61: Intl already renders the minus for a negative amount, so formatting the value as it comes
  // in and then prefixing a sign produced "−-$5.00" with two different minus characters. The sign is
  // now added once, to the magnitude.
  const formatted = formatCurrency(Math.abs(amount), currency, locale);
  if (amount > 0) return { text: `+${formatted}`, sign: "+", colorClass: "text-emerald-600" };
  if (amount < 0) return { text: `−${formatted}`, sign: "−", colorClass: "text-rose-600" };
  return { text: formatted, sign: "", colorClass: "text-text-secondary" };
}