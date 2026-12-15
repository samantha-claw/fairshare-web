// Invite links (#45). One place that decides whether a /join link is usable, shared by the page and
// the login hop, so both read the link the same way. Pure on purpose: no React, no Supabase, so the
// rules are testable without a browser or a database.

/** The path every invite link, QR code and empty state points at. */
export const JOIN_PATH = "/join";

/** Where a signed-out visitor is sent, with the invite as ?next= so the hop returns to it. */
export const LOGIN_PATH = "/login";

/**
 * `incomplete`: the link has no group id or no token (a hand-typed or truncated link).
 * `invalid`: both are present but cannot be a group id or token.
 */
export type InviteProblem = "incomplete" | "invalid";

export interface JoinInvite {
  groupId: string | null;
  token: string | null;
  problem: InviteProblem | null;
}

// groups.id and groups.invite_token are uuid columns (baseline schema). A token that is not a uuid
// cannot match anything, and handing it to get_group_preview_with_token would surface the raw
// Postgres 22P02 "invalid input syntax for type uuid" message in the UI instead of a real answer.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Read an invite link out of a query string. Only `id` and `token` are read: an incoming `next` is
 * ignored rather than forwarded, so this page never turns into the open redirect tracked as #29.
 */
export function readInvite(search: string | URLSearchParams): JoinInvite {
  const params = typeof search === "string" ? new URLSearchParams(search) : search;
  const groupId = (params.get("id") ?? "").trim();
  const token = (params.get("token") ?? "").trim();

  if (!groupId || !token) {
    return { groupId: groupId || null, token: token || null, problem: "incomplete" };
  }
  if (!UUID.test(groupId) || !UUID.test(token)) {
    return { groupId, token, problem: "invalid" };
  }
  return { groupId, token, problem: null };
}

/** The relative path back to this invite, for the post-login hop. Always app-relative. */
export function buildJoinPath(groupId: string, token: string): string {
  const query = new URLSearchParams({ id: groupId, token });
  return `${JOIN_PATH}?${query.toString()}`;
}

/** Null when the link is not usable, so callers cannot build a hop for a broken invite. */
export function buildJoinReturnPath(invite: JoinInvite): string | null {
  if (invite.problem || !invite.groupId || !invite.token) return null;
  return buildJoinPath(invite.groupId, invite.token);
}

/**
 * The sign-in hop for a signed-out visitor: `/login?next=<the invite>`. The locale is not in this
 * string because the caller navigates through the locale-aware router, which prefixes it.
 */
export function buildLoginHref(invite: JoinInvite): string | null {
  const returnPath = buildJoinReturnPath(invite);
  if (!returnPath) return null;
  return `${LOGIN_PATH}?next=${encodeURIComponent(returnPath)}`;
}

/**
 * The absolute join URL for a token this page holds, or an empty string when there is no token.
 *
 * #34: a link with an empty token is worse than no link, because it looks shareable and cannot join.
 * Every caller builds the URL through here so a tokenless link cannot be produced by accident.
 */
export function buildJoinUrl(origin: string, groupId: string, token: string | null | undefined): string {
  if (!token) return "";
  return `${origin}${buildJoinPath(groupId, token)}`;
}

/**
 * What a scanned URL means for this app, when it is a `/join` link at all.
 *
 * `null` means the URL is not a join link and the caller should keep looking. `problem` means it is a
 * join link that cannot be used, which is the case the scanner used to turn into a tokenless URL that
 * opened the join page and could never join.
 */
export function scannedJoinTarget(
  url: string
): { href: string; groupId: string; token: string } | { problem: InviteProblem } | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.pathname !== JOIN_PATH) return null;

  const invite = readInvite(parsed.searchParams);
  if (invite.problem || !invite.groupId || !invite.token) {
    return { problem: invite.problem ?? "incomplete" };
  }
  return {
    href: buildJoinPath(invite.groupId, invite.token),
    groupId: invite.groupId,
    token: invite.token,
  };
}
