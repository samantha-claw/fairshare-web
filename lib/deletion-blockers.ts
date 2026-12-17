// #215 — the deletion refusal carries the groups that block it, in `error.details`. These helpers read
// that payload and turn it into the lines the dialog shows, so the dialog does not parse a payload
// inline. The shape was measured in Postgres (`GET STACKED DIAGNOSTICS`, refusal contract on #215) and
// has not been observed through an authenticated PostgREST response, so parsing stays defensive: JSON
// text is the expected form, an already-parsed value is accepted rather than thrown away.

import { formatStoredAmount } from "@/lib/money";

export interface DeletionBlocker {
  group_id: string;
  group_name: string;
  currency: string;
  net_balance: number;
}

/**
 * The machine identifiers the database raises, from the refusal contract on #215 (comment 7685421518,
 * measured at `386ad84`). Matched by exact equality: they are the only field that tells the two `23514`
 * refusals apart, and none of them is ever shown to a person.
 */
export const CANNOT_DELETE_HAS_OPEN_BALANCES = "CANNOT_DELETE_HAS_OPEN_BALANCES";
export const CANNOT_DELETE_HAS_DEBT = "CANNOT_DELETE_HAS_DEBT";

/**
 * The message is the discriminator, not the SQLSTATE: `23514` covers open balances, the deleted-account
 * guard and ordinary CHECK violations alike, so branching on the code would conflate three different
 * refusals. Nothing here reads `code`, and nothing here shows an identifier to a person.
 */
interface RefusalError {
  code?: string | null;
  message?: string | null;
}

/** Open balances: the balances identifier, and then `details` carries the groups as a JSON array. */
export function isOpenBalancesRefusal(error: RefusalError | null | undefined): boolean {
  return error?.message === CANNOT_DELETE_HAS_OPEN_BALANCES;
}

/** Owes a pending settlement: the debt identifier, with no `details`. */
export function isHasDebtRefusal(error: RefusalError | null | undefined): boolean {
  return error?.message === CANNOT_DELETE_HAS_DEBT;
}

/**
 * `details` is expected as JSON text, the form the database raises and the one measured on #215; the
 * HTTP form is unverified, so an already-parsed value is accepted too. Anything that is not a usable
 * entry is dropped rather than rendered as `undefined`.
 */
export function parseDeletionBlockers(details: unknown): DeletionBlocker[] {
  const value = readDetails(details);
  if (!Array.isArray(value)) return [];

  const blockers: DeletionBlocker[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as Record<string, unknown>;
    const groupId = typeof entry.group_id === "string" ? entry.group_id : null;
    const groupName = typeof entry.group_name === "string" ? entry.group_name : null;
    const currency = typeof entry.currency === "string" ? entry.currency : null;
    const net = typeof entry.net_balance === "number" ? entry.net_balance : Number(entry.net_balance);
    if (!groupId || !groupName || !currency || !Number.isFinite(net)) continue;
    blockers.push({ group_id: groupId, group_name: groupName, currency, net_balance: net });
  }
  return blockers;
}

/**
 * The payload: one entry per group per currency bucket, raised as JSON text.
 *
 * The array branch is defensive handling for a client that hands us an already-parsed value. It is not
 * an alternative contract, and nothing in the app relies on it.
 */
function readDetails(details: unknown): unknown {
  if (typeof details === "string") {
    const text = details.trim();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  return Array.isArray(details) ? details : null;
}

/**
 * `net_balance` arrives as a decimal in major units at scale 2 (answered on #215), so it goes to the
 * decimal formatter with its own currency: no division by 100 and no minor-units parsing.
 */
export function formatBlockerAmount(entry: DeletionBlocker, locale: string): string {
  return formatStoredAmount(entry.net_balance, entry.currency, locale);
}

export interface BlockerLine {
  key: string;
  name: string;
  amounts: string;
}

/**
 * One line per group, deduped by `group_id`: a group holding two currencies is named once with both
 * amounts, which is why the payload is not rendered entry by entry.
 */
export function groupBlockerLines(entries: readonly DeletionBlocker[], locale: string): BlockerLine[] {
  const byGroup = new Map<string, { name: string; amounts: string[] }>();

  for (const entry of entries) {
    const amount = formatBlockerAmount(entry, locale);
    const existing = byGroup.get(entry.group_id);
    if (existing) existing.amounts.push(amount);
    else byGroup.set(entry.group_id, { name: entry.group_name, amounts: [amount] });
  }

  return [...byGroup.entries()].map(([key, value]) => ({
    key,
    name: value.name,
    amounts: value.amounts.join(" · "),
  }));
}
