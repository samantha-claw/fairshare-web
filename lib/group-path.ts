// #460 — a group id that does not exist answers 200, because the decision is made in the browser.
// The malformed half of that can be settled before the route renders, and it is the half a crawler
// or a monitor actually hits. These helpers are pure, so the rule can be tested without a server:
// middleware asks them, and the test asks the same functions.
import { routing } from "@/i18n/routing";

/** The locales the app serves, read from `i18n/routing.ts` so the two cannot drift apart. */
export const LOCALES = routing.locales;

export type Locale = (typeof routing.locales)[number];

/** A canonical UUID, any version: the only shape `groups.id` ever has. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a string could name a group at all, without asking the database. */
export function isGroupIdShaped(id: string): boolean {
  return UUID.test(id);
}

export type MalformedGroupPath = { locale: Locale; id: string };

/**
 * The group path, when its id cannot be a group: `<locale>/dashboard/groups/<id>` with an id that is
 * not a UUID. Null for everything else, deliberately:
 *
 * - no locale prefix: next-intl's middleware owns that redirect, and rewriting first would answer
 *   the pathless URL instead of sending it into a locale;
 * - `new`: a static sibling route, not an id;
 * - a UUID-shaped id: the server cannot tell a typo'd uuid from a deleted group without a read, and
 *   a read on every navigation is the cost #460 declined. A false 404 on a real group is worse than
 *   a 200 on a fake one.
 *
 * It is depth-agnostic past the id on purpose: `<locale>/dashboard/groups/nope/anything` is claimed
 * too, because no group exists for that id to have a subpage. A choice, not an oversight - if the
 * app ever serves a public path under a group id, this rule has to learn the difference.
 */
export type WellFormedGroupPath = { locale: Locale; id: string };

/**
 * The group path, when its id could name a group: `<locale>/dashboard/groups/<uuid>`.
 *
 * Middleware uses this to mark the request, not to decide anything. Whether the group exists is the
 * layout's read - it has the user's session and this file does not - so the mark only tells the
 * not-found boundary which card to render when that read comes back empty. Null for `new` and for
 * every non-UUID id, which `malformedGroupPath` already owns.
 */
export function wellFormedGroupPath(pathname: string): WellFormedGroupPath | null {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length < 4) return null;
  const locale = LOCALES.find((candidate) => candidate === parts[0]);
  if (!locale) return null;
  if (parts[1] !== "dashboard" || parts[2] !== "groups") return null;
  const id = parts[3];
  if (id === "new") return null;
  if (!isGroupIdShaped(id)) return null;
  return { locale, id };
}

export function malformedGroupPath(pathname: string): MalformedGroupPath | null {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length < 4) return null;
  const locale = LOCALES.find((candidate) => candidate === parts[0]);
  if (!locale) return null;
  if (parts[1] !== "dashboard" || parts[2] !== "groups") return null;
  const id = parts[3];
  if (id === "new") return null;
  if (isGroupIdShaped(id)) return null;
  return { locale, id };
}
