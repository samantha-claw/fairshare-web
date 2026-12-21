// [API] Stage 2B step 1: the money module (RFC #1 / #53, docs/DECISIONS.md).
//
// Storage stays `numeric(12,2)` in the database (RFC #1 3.1 B). Inside the app money is an integer
// number of minor units - cents, fils, yen - and conversion happens exactly once, at the boundary:
// `toMinorUnits` on the way in, `fromMinorUnits` and `formatMoney` on the way out.
//
// The rules this module exists to hold:
//
//   * No floating-point arithmetic. Every multiply and divide is done on BigInt. A number input is
//     read through its shortest exact decimal string, so a float artifact such as 0.1 + 0.2 is
//     refused rather than rounded into a cent.
//   * One allocator: largest remainder (Hamilton), tie-break on `user_id` ascending by code unit,
//     never localeCompare, which orders differently on a different machine (RFC #1 3.3 A).
//   * Allocation is total-preserving. The shares always sum to the input exactly: negative totals,
//     a zero total, a single participant, a zero-weight participant and an uneven remainder all
//     keep the invariant.
//   * The currency allow-list and the exponent come from Intl, never from a hardcoded 2, so JPY has
//     no fraction digits and KWD has three (RFC #1, currency ownership).
//
// What this module deliberately does not do: read or write the database, decide who may spend what,
// or accept user input formatting. Arabic-Indic digits and a decimal comma are normalized by the UI
// before they reach here; the parser below accepts an ASCII decimal point and nothing else, so a
// thousands separator can never be mistaken for a decimal one.

export type CurrencyCode = string;

/** An integer count of the currency's smallest unit: 1234 is $12.34 in USD. */
export type MinorUnits = number;

export type MoneyErrorCode =
  | "unsupported_currency"
  | "invalid_amount"
  | "invalid_total"
  | "invalid_participants"
  | "invalid_weight"
  | "invalid_percentage"
  | "percentage_total"
  | "duplicate_participant"
  | "amount_out_of_range";

export class MoneyError extends Error {
  readonly code: MoneyErrorCode;

  constructor(code: MoneyErrorCode, message: string) {
    super(message);
    this.name = "MoneyError";
    this.code = code;
  }
}

// ─── Currency ────────────────────────────────────────────────────────────────────────────────────

const SUPPORTED_CURRENCIES: readonly string[] = Intl.supportedValuesOf("currency");
const SUPPORTED_SET = new Set(SUPPORTED_CURRENCIES);

/** The allow-list, from the runtime's own currency table rather than a hand-written list. */
export function supportedCurrencies(): readonly string[] {
  return SUPPORTED_CURRENCIES;
}

export function isSupportedCurrency(currency: string): boolean {
  return typeof currency === "string" && SUPPORTED_SET.has(currency.trim().toUpperCase());
}

function normalizeCurrency(currency: string): string {
  const code = typeof currency === "string" ? currency.trim().toUpperCase() : "";
  if (!SUPPORTED_SET.has(code)) {
    throw new MoneyError("unsupported_currency", `Unsupported currency: ${String(currency)}`);
  }
  return code;
}

/**
 * The code a *display* formatter may render, or null when this runtime's table does not know it.
 *
 * `formatMoney` is presentation and must not take a page down: a group stored with a code this
 * runtime cannot format still has to render, so it falls back to the code as text. Everything that
 * does arithmetic - `currencyExponent`, `toMinorUnits`, `fromMinorUnits`, `allocate` - keeps
 * throwing, because a guessed exponent would silently change what an amount means.
 */
function displayCurrency(currency: string): string | null {
  const code = typeof currency === "string" ? currency.trim().toUpperCase() : "";
  return SUPPORTED_SET.has(code) ? code : null;
}

const exponentCache = new Map<string, number>();

/** How many decimal places the currency's smallest unit has: 2 for USD and EGP, 0 for JPY, 3 for KWD. */
export function currencyExponent(currency: string): number {
  const code = normalizeCurrency(currency);
  const cached = exponentCache.get(code);
  if (cached !== undefined) return cached;

  const resolved = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: code,
  }).resolvedOptions();
  const exponent = resolved.maximumFractionDigits ?? 2;

  exponentCache.set(code, exponent);
  return exponent;
}

// ─── Integers and decimal text ───────────────────────────────────────────────────────────────────

const ZERO = BigInt(0);
const TEN = BigInt(10);
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE = BigInt(Number.MIN_SAFE_INTEGER);

function pow10(exponent: number): bigint {
  let result = BigInt(1);
  for (let i = 0; i < exponent; i += 1) result *= TEN;
  return result;
}

function toBigIntMinor(minor: MinorUnits, code: MoneyErrorCode = "invalid_total"): bigint {
  if (typeof minor !== "number" || !Number.isSafeInteger(minor)) {
    throw new MoneyError(code, `Minor units must be a safe integer, got ${String(minor)}`);
  }
  return BigInt(minor);
}

function toSafeNumber(value: bigint, code: MoneyErrorCode): MinorUnits {
  if (value > MAX_SAFE || value < MIN_SAFE) {
    throw new MoneyError(code, `Value is outside the safe integer range: ${value.toString()}`);
  }
  return Number(value);
}

// An optional sign, digits, and an optional fraction after an ASCII decimal point. No thousands
// separators, no exponent notation, no decimal comma: see the header for why.
const DECIMAL_PATTERN = /^([+-]?)(\d+)(?:\.(\d*))?$/;

function parseDecimal(value: string | number, exponent: number, code: MoneyErrorCode): bigint {
  const text = typeof value === "number" ? String(value) : value.trim();
  const match = DECIMAL_PATTERN.exec(text);

  if (!match) {
    throw new MoneyError(code, `Not a decimal amount: ${JSON.stringify(String(value))}`);
  }

  const [, sign, whole, fraction = ""] = match;

  // Exactness: a value carrying more precision than the currency can hold is refused, not rounded.
  if (fraction.length > exponent) {
    throw new MoneyError(
      code,
      `Too many decimal places for this currency: ${JSON.stringify(text)} has ${fraction.length}, the currency holds ${exponent}`
    );
  }

  const scaled = BigInt(whole) * pow10(exponent) + BigInt(fraction.padEnd(exponent, "0") || "0");
  return sign === "-" ? -scaled : scaled;
}

/** Parse an amount - decimal string, or an integer-safe number - into minor units. */
export function toMinorUnits(amount: string | number, currency: string): MinorUnits {
  const code = normalizeCurrency(currency);
  const scaled = parseDecimal(amount, currencyExponent(code), "invalid_amount");
  return toSafeNumber(scaled, "invalid_amount");
}

/**
 * One stored amount as money, or a dash when it cannot be read exactly.
 *
 * For a value that is already exact: a `numeric(12,2)` row, or a balance the server computed. It
 * converts once through `toMinorUnits` and formats the integer, so no float is ever rounded at
 * display. A value that is more precise than the currency holds is not a real amount, and a dash is
 * the honest thing to show rather than a number rounded into existence.
 *
 * **Not for a total this client added up.** A float sum can land on 1234.5600000000001, which this
 * would turn into a dash; a screen that sums has to sum in minor units first (#112 slice 2) and
 * format the integer. Every such screen does that now, which is why the rounding bridge that used to
 * live in `formatCurrency` is gone with that function.
 */
export function formatStoredAmount(
  amount: number | string | null | undefined,
  currency: string,
  locale = "en-US"
): string {
  if (amount === null || amount === undefined) return "\u2014";
  // #39: a stored row can carry any three letters, and an unknown code should read as the default
  // currency rather than as one that does not exist. This is now the only place that rule lives.
  const code = isSupportedCurrency(currency) ? currency.trim().toUpperCase() : "USD";
  try {
    return formatMoney(toMinorUnits(amount, code), code, locale);
  } catch (error) {
    if (error instanceof MoneyError) return "\u2014";
    throw error;
  }
}

/**
 * One stored amount in minor units, or null when it cannot be read exactly.
 *
 * Null rather than a throw, because one unreadable row must not take out a page or an export; and
 * null rather than a silent 0, because a value carrying more decimal places than the currency holds
 * is a data problem that should show up as missing rather than quietly become zero.
 */
export function toMinorUnitsOrNull(
  amount: number | string | null | undefined,
  currency: string
): MinorUnits | null {
  if (amount === null || amount === undefined) return null;
  try {
    return toMinorUnits(amount, currency);
  } catch (error) {
    if (error instanceof MoneyError) return null;
    throw error;
  }
}

/** The exact decimal text for an amount in minor units, with the currency's own precision. */
export function fromMinorUnits(minor: MinorUnits, currency: string): string {
  const code = normalizeCurrency(currency);
  const exponent = currencyExponent(code);
  const value = toBigIntMinor(minor);

  const negative = value < ZERO;
  const absolute = negative ? -value : value;
  const scale = pow10(exponent);
  const whole = absolute / scale;
  const fraction = absolute % scale;

  const fractionText =
    exponent === 0 ? "" : `.${fraction.toString().padStart(exponent, "0")}`;

  return `${negative ? "-" : ""}${whole.toString()}${fractionText}`;
}

// ─── Formatting (display only, never an input to arithmetic) ─────────────────────────────────────

// Formatters are reused: formatMoney runs once per row in a list, and building four NumberFormats per
// call would be four allocations for a display string.
const formatterCache = new Map<string, Intl.NumberFormat>();

function cachedFormatter(key: string, build: () => Intl.NumberFormat): Intl.NumberFormat {
  const cached = formatterCache.get(key);
  if (cached) return cached;
  const formatter = build();
  formatterCache.set(key, formatter);
  return formatter;
}

const signPrefixCache = new Map<string, string>();

/**
 * What the locale puts in front of the digits of a negative amount: "-" in en-US, the Arabic letter
 * mark plus "-" plus a right-to-left mark in ar-EG. Taken from Intl rather than hardcoded, because
 * the sign is placed by the locale and a hardcoded prefix gets RTL wrong.
 *
 * It is a probe over -1 rather than the amount being formatted on purpose: the whole part of any
 * amount below one major unit is 0, and `-0n` is `0n`, so formatting a negative amount here would
 * drop the sign for exactly the values that need it most.
 */
function signPrefix(locale: string, currency: string): string {
  const key = `${locale}|${currency}`;
  const cached = signPrefixCache.get(key);
  if (cached !== undefined) return cached;

  const probe = cachedFormatter(`probe|${locale}|${currency}`, () =>
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    })
  ).formatToParts(BigInt(-1));

  // Everything up to and including the sign, and nothing after it: the currency symbol and the
  // bidi marks that follow the sign belong to the amount's own parts, and taking them here too would
  // print them twice.
  const minusIndex = probe.findIndex((part) => part.type === "minusSign");
  const leading = (minusIndex === -1 ? [] : probe.slice(0, minusIndex + 1)).map((part) => part.value);

  // Every currency format ICU ships puts the sign before the digits. If one ever does not, the sign
  // is still shown rather than silently dropped, just ahead of the digits.
  const prefix = leading.join("");
  const signed = prefix.includes("-") || prefix.includes("\u2212") ? prefix : `-${prefix}`;

  signPrefixCache.set(key, signed);
  return signed;
}

/**
 * The text for an amount whose currency this runtime does not know: the amount at two decimals with
 * the code beside it, so the reader sees both the number and why it is not a symbol.
 */
function formatUnknownCurrency(value: bigint, currency: string, locale: string): string {
  const raw = typeof currency === "string" && currency.trim() ? currency.trim() : "?";
  const negative = value < ZERO;
  const absolute = negative ? -value : value;
  const scale = pow10(2);
  const whole = absolute / scale;
  const fraction = absolute % scale;

  try {
    const separator = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
      .formatToParts(BigInt(0))
      .find((part) => part.type === "decimal")?.value ?? ".";
    const wholeText = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(whole);
    const fractionText = new Intl.NumberFormat(locale, {
      useGrouping: false,
      minimumIntegerDigits: 2,
      maximumFractionDigits: 0,
    }).format(fraction);
    return `${negative ? "-" : ""}${wholeText}${separator}${fractionText} ${raw}`;
  } catch {
    // A locale the runtime cannot resolve is no reason to lose the amount either.
    const wholeText = whole.toString();
    const fractionText = fraction.toString().padStart(2, "0");
    return `${negative ? "-" : ""}${wholeText}.${fractionText} ${raw}`;
  }
}

/**
 * Format for display. Intl supplies grouping, the currency symbol and the sign placement; the digits
 * are exact integers handed to it as BigInt, so nothing is divided by a power of ten as a float and
 * nothing is rounded on the way out.
 *
 * A code this runtime does not know renders as the amount plus the code rather than throwing: this is
 * the one place in the module that tolerates an unknown currency, because presentation must not take
 * a page down.
 */
export function formatMoney(minor: MinorUnits, currency: string, locale = "en-US"): string {
  const value = toBigIntMinor(minor);
  const code = displayCurrency(currency);
  if (code === null) return formatUnknownCurrency(value, currency, locale);
  const exponent = currencyExponent(code);

  // The sign comes from the amount, never from the formatted whole part: the whole part of an amount
  // under one major unit is 0, and negating it is still 0, which is how -5 USD became $0.05.
  const negative = value < ZERO;
  const absolute = negative ? -value : value;
  const scale = pow10(exponent);
  const whole = absolute / scale;
  const fraction = absolute % scale;

  const wholeParts = cachedFormatter(`whole|${locale}|${code}`, () =>
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency: code,
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    })
  ).formatToParts(whole);

  const out: string[] = [];
  if (negative) out.push(signPrefix(locale, code));

  if (exponent === 0) {
    for (const part of wholeParts) out.push(part.value);
    return out.join("");
  }

  const decimalSeparator = cachedFormatter(`sep|${locale}`, () =>
    new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  )
    .formatToParts(BigInt(0))
    .find((part) => part.type === "decimal")?.value ?? ".";

  const fractionText = cachedFormatter(`frac|${locale}|${exponent}`, () =>
    new Intl.NumberFormat(locale, {
      useGrouping: false,
      minimumIntegerDigits: exponent,
      maximumFractionDigits: 0,
    })
  ).format(fraction);

  // The fraction goes straight after the integer digits, so the currency symbol and the sign stay
  // wherever the locale puts them. If a format ever has no integer part, the fraction is appended
  // rather than dropped.
  let lastInteger = -1;
  wholeParts.forEach((part, index) => {
    if (part.type === "integer") lastInteger = index;
  });
  const insertAfter = lastInteger === -1 ? wholeParts.length - 1 : lastInteger;

  if (insertAfter < 0) {
    out.push(decimalSeparator, fractionText);
    return out.join("");
  }

  wholeParts.forEach((part, index) => {
    out.push(part.value);
    if (index === insertAfter) out.push(decimalSeparator, fractionText);
  });

  return out.join("");
}

// ─── Allocation ──────────────────────────────────────────────────────────────────────────────────

export interface AllocationParticipant {
  userId: string;
  /** Relative weight: 1 each for an equal split, the share count for a share split, basis points for a percentage split. */
  weight: number;
}

export interface AllocationShare {
  userId: string;
  amountMinor: MinorUnits;
}

function compareUserIds(a: string, b: string): number {
  // Code-unit order, not localeCompare: the same input must split the same way on every machine.
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * Split a total across weighted participants by the largest-remainder method.
 *
 * Every participant first gets the floor of their exact share; the units left over (always fewer
 * than the participant count) go one each to the participants with the largest remainders, ties
 * broken by `userId` ascending. The result always sums to `totalMinor`.
 */
export function allocate(
  totalMinor: MinorUnits,
  participants: readonly AllocationParticipant[]
): AllocationShare[] {
  const total = toBigIntMinor(totalMinor, "invalid_total");

  if (participants.length === 0) {
    throw new MoneyError("invalid_participants", "An allocation needs at least one participant");
  }

  const seen = new Set<string>();
  for (const participant of participants) {
    if (typeof participant.userId !== "string" || participant.userId.length === 0) {
      throw new MoneyError("invalid_participants", "Every participant needs a userId");
    }
    if (seen.has(participant.userId)) {
      throw new MoneyError(
        "duplicate_participant",
        `Participant appears twice: ${participant.userId}`
      );
    }
    seen.add(participant.userId);

    if (!Number.isSafeInteger(participant.weight) || participant.weight < 0) {
      throw new MoneyError(
        "invalid_weight",
        `Weight must be a non-negative integer, got ${String(participant.weight)}`
      );
    }
  }

  const weights = participants.map((participant) => BigInt(participant.weight));
  const totalWeight = weights.reduce((sum, weight) => sum + weight, ZERO);

  if (totalWeight === ZERO) {
    throw new MoneyError("invalid_weight", "At least one participant needs a positive weight");
  }

  const negative = total < ZERO;
  const absolute = negative ? -total : total;

  const bases = weights.map((weight) => (absolute * weight) / totalWeight);
  const remainders = weights.map((weight) => (absolute * weight) % totalWeight);

  const leftover = Number(absolute - bases.reduce((sum, base) => sum + base, ZERO));

  // Largest remainder first, then userId ascending. A zero-weight participant has a zero remainder,
  // so it can never take a leftover unit.
  const order = participants
    .map((participant, index) => ({ index, userId: participant.userId, remainder: remainders[index] }))
    .sort((a, b) => {
      if (a.remainder !== b.remainder) return a.remainder > b.remainder ? -1 : 1;
      return compareUserIds(a.userId, b.userId);
    });

  const amounts = bases.slice();
  for (let i = 0; i < leftover; i += 1) {
    amounts[order[i].index] += BigInt(1);
  }

  return participants.map((participant, index) => ({
    userId: participant.userId,
    amountMinor: toSafeNumber(negative ? -amounts[index] : amounts[index], "amount_out_of_range"),
  }));
}

/** Split equally. The remainder goes to the lowest user ids, so the same group always splits the same way. */
export function allocateEqually(
  totalMinor: MinorUnits,
  userIds: readonly string[]
): AllocationShare[] {
  return allocate(
    totalMinor,
    userIds.map((userId) => ({ userId, weight: 1 }))
  );
}

/** Split by integer share counts, the way an expense split by "2 shares, 1 share" is meant. */
export function allocateByShares(
  totalMinor: MinorUnits,
  shares: readonly { userId: string; shares: number }[]
): AllocationShare[] {
  return allocate(
    totalMinor,
    shares.map((share) => ({ userId: share.userId, weight: share.shares }))
  );
}

/** Percentages are stored to two decimals, so they arrive here as basis points: 33.33% is 3333. */
export function percentToBasisPoints(percent: string | number): number {
  const basisPoints = toSafeNumber(parseDecimal(percent, 2, "invalid_percentage"), "invalid_percentage");
  if (basisPoints < 0 || basisPoints > 10000) {
    throw new MoneyError("invalid_percentage", `Percentage must be between 0 and 100, got ${String(percent)}`);
  }
  return basisPoints;
}

/** Split by percentages that must total exactly 100.00 - no tolerance, per RFC #1. */
export function allocateByPercentages(
  totalMinor: MinorUnits,
  parts: readonly { userId: string; basisPoints: number }[]
): AllocationShare[] {
  const totalBasisPoints = parts.reduce((sum, part) => {
    if (!Number.isSafeInteger(part.basisPoints) || part.basisPoints < 0) {
      throw new MoneyError(
        "invalid_percentage",
        `Basis points must be a non-negative integer, got ${String(part.basisPoints)}`
      );
    }
    return sum + part.basisPoints;
  }, 0);

  if (totalBasisPoints !== 10000) {
    throw new MoneyError(
      "percentage_total",
      `Percentages must total exactly 100, got ${(totalBasisPoints / 100).toFixed(2)}`
    );
  }

  return allocate(
    totalMinor,
    parts.map((part) => ({ userId: part.userId, weight: part.basisPoints }))
  );
}

// ─── Compare and check ──────────────────────────────────────────────────────────────────────────

export function sumMinor(values: readonly MinorUnits[]): MinorUnits {
  const total = values.reduce((sum, value) => sum + toBigIntMinor(value), ZERO);
  return toSafeNumber(total, "amount_out_of_range");
}

export function compareMinor(a: MinorUnits, b: MinorUnits): -1 | 0 | 1 {
  const left = toBigIntMinor(a);
  const right = toBigIntMinor(b);
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/**
 * The invariant every persisted split has to satisfy: the shares sum to the expense amount exactly,
 * with no tolerance (RFC #1). The server action and the tests both call this.
 */
export function assertExactTotal(
  shares: readonly AllocationShare[],
  totalMinor: MinorUnits
): void {
  const sum = sumMinor(shares.map((share) => share.amountMinor));
  if (sum !== totalMinor) {
    throw new MoneyError(
      "invalid_total",
      `Shares sum to ${sum} but the total is ${totalMinor}`
    );
  }
}
