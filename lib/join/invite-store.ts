// #34: the join page takes the token out of the address bar as soon as it has read the invite, so a
// reload of the confirm screen would otherwise land on `?id=<group>` with no token. readInvite calls
// that incomplete, and the visitor's only route left is asking the owner for a new link, which
// invalidates everyone else's. The invite is kept for the tab instead, keyed by group id.
//
// sessionStorage, not localStorage: the token dies with the tab, and a second tab gets nothing it did
// not itself open.

import { readInvite, type JoinInvite } from "@/lib/join/invite-link";

const KEY_PREFIX = "fairshare:join-invite:";

/** The storage key for one group's invite. Exported so a test can assert what lands there. */
export function inviteStorageKey(groupId: string): string {
  return `${KEY_PREFIX}${groupId}`;
}

/** Keep a usable invite for this tab. A broken invite is not stored: it could not join anyway. */
export function rememberInvite(invite: JoinInvite): void {
  if (typeof window === "undefined") return;
  if (invite.problem !== null || !invite.groupId || !invite.token) return;
  try {
    window.sessionStorage.setItem(inviteStorageKey(invite.groupId), invite.token);
  } catch {
    // Storage can be full or blocked. That costs the reload recovery, not the join in front of us.
  }
}

/**
 * The invite this tab already took for this group, or null.
 *
 * The stored value is read back through readInvite rather than trusted, so anything that is not a
 * well-formed group id and token comes back as null instead of as an invite the page would try.
 */
export function recallInvite(groupId: string | null | undefined): JoinInvite | null {
  if (typeof window === "undefined" || !groupId) return null;
  let token: string | null = null;
  try {
    token = window.sessionStorage.getItem(inviteStorageKey(groupId));
  } catch {
    return null;
  }
  if (!token) return null;
  const invite = readInvite(`?id=${encodeURIComponent(groupId)}&token=${encodeURIComponent(token)}`);
  return invite.problem === null ? invite : null;
}
