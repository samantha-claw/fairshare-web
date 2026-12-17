// #92 — the settlement cap's refusal, as the app reads it.
//
// `create_settlement` refuses a request that would put the caller's pending instalments over what
// they owe, and it says so with SQLSTATE `P0092` (a user-defined code in the `P0` class, chosen in
// the database half so a bare `RAISE`'s `P0001` stays generic and `23514` keeps meaning only "the
// amount is more than you owe"). The numbers travel in `DETAIL` as `pending=<n> room=<n>
// currency=<code>` so the client can write its own sentence instead of parsing prose.
//
// The amounts are kept as the strings the database sent and handed to the formatter, which reads a
// stored amount exactly: parsing them into floats here would round a three-decimal currency on the
// way to the screen, which is the class of defect #112 spent a sprint removing.

export type SettlementCapDetail = {
  /** What the caller already has waiting for approval, in `currency`. */
  pending: string;
  /** What is still available to request, in `currency`. Clamped at zero by the database. */
  room: string;
  /** The group's currency, three letters. */
  currency: string;
};

const AMOUNT = /^-?\d+(?:\.\d+)?$/;
const CURRENCY = /^[A-Za-z]{3}$/;

/**
 * Read `pending=<n> room=<n> currency=<code>` out of a PostgREST `details` string.
 *
 * Returns null rather than guessing when any part is missing or unreadable: a sentence with a
 * wrong number in it is worse than a sentence without numbers, and the caller has one for that case.
 */
export function parseSettlementCapDetail(
  details: string | null | undefined
): SettlementCapDetail | null {
  if (!details) return null;

  const fields = new Map<string, string>();
  // Whitespace only: a comma is a decimal separator in some locales, so splitting on it would turn
  // `pending=30,00` into a field of `30` and silently accept a number that is not an amount.
  for (const part of details.split(/\s+/)) {
    const [key, ...rest] = part.split("=");
    if (!key || rest.length === 0) continue;
    fields.set(key.trim().toLowerCase(), rest.join("=").trim());
  }

  const pending = fields.get("pending");
  const room = fields.get("room");
  const currency = fields.get("currency");

  if (!pending || !room || !currency) return null;
  if (!AMOUNT.test(pending) || !AMOUNT.test(room)) return null;
  if (!CURRENCY.test(currency)) return null;

  return { pending, room, currency: currency.toUpperCase() };
}
