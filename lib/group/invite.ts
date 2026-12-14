// #34/#268: `get_group_details` returns `invite: {active, expires_at}` for the group owner and null
// for everyone else. The share modal reads `invite?.active` and `invite?.expires_at`, so a renamed
// field, an extra nesting level or a different type would render the resting state with no error and
// no failing test. This parses instead of casting, so drift fails loudly on the page that reads it.

import type { GroupInvite } from "@/types/group";

export function parseGroupInvite(raw: unknown): GroupInvite | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new TypeError("group invite: expected an object or null");
  }

  const candidate = raw as Record<string, unknown>;
  if (typeof candidate.active !== "boolean") {
    throw new TypeError("group invite: `active` must be a boolean");
  }
  if (!("expires_at" in candidate)) {
    throw new TypeError("group invite: `expires_at` is missing");
  }
  if (candidate.expires_at !== null && typeof candidate.expires_at !== "string") {
    throw new TypeError("group invite: `expires_at` must be a string or null");
  }

  return { active: candidate.active, expires_at: candidate.expires_at as string | null };
}
