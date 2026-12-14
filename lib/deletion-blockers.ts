// #215 — the deletion refusal carries the groups that block it, in `error.details`. These helpers read
// that payload and turn it into the lines the dialog shows, so the dialog does not parse a payload
// inline. The shape is JSON text (the documented PostgREST contract, answered on #215) and that is the
// path these helpers take; anything else is handled defensively, not as an alternative contract.

import { formatCurrency } from "@/lib/utils";

export interface DeletionBlocker {
  group_id: string;
  group_name: string;
  currency: string;
  net_balance: number;
}

/**
 * The SQLSTATE the database raises for open balances. The message text is for humans and can change, so
 * the code is what is matched; the older debt codes are handled separately.
 *
 * `23514` is not unique to this refusal: the deleted-account guard raises it too
 * (`CANNOT_ADD_DELETED_ACCOUNT`). So the code alone only says "the database refused this write". What
 * makes it a balance refusal is the payload, and the dialog renders the group list only when that
 * payload parses into a non-empty blockers array; anything else falls back to the generic message.
 */
const OPEN_BALANCES_SQLSTATE = "23514";

export function isOpenBalancesRefusal(
  error: { code?: string | null } | null | undefined
): boolean {
  return error?.code === OPEN_BALANCES_SQLSTATE;
}

/**
 * `details` arrives as JSON text: the documented PostgREST contract delivers it that way (answered on
 * #215), so parsing text is the primary path. Anything that is not a usable entry is dropped rather
 * than rendered as `undefined`.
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
 * The documented payload: one entry per group per currency bucket, serialised as JSON text.
 *
 * The array branch is defensive handling only, for a client that hands us an already-parsed value. It
 * is not an alternative contract and nothing in the app relies on it; the contract says text.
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
  return formatCurrency(entry.net_balance, entry.currency, locale);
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
