// [API] #105: how the friend search combines two lookups.
//
// Two RPCs answer two different questions, and they are deliberately not interchangeable:
//
//   search_users_by_username(prefix)   public profiles whose username starts with the query.
//                                      Keeps its `is_public = true` filter. A prefix endpoint that
//                                      ignores visibility is a username directory, which is what
//                                      #30, #31 and #62 are about, so it is not touched here.
//
//   find_user_by_exact_username(name)  the one profile whose username IS the query, public or not.
//                                      This is what makes a brand-new private signup findable
//                                      (#105). It discloses no more than `send_friend_request`
//                                      already does, since that function already answers "does this
//                                      exact name exist".
//
// They run together, once per debounced keystroke, and the exact hit is pinned to the top.
//
// Why both, rather than one short-circuiting the other:
//
//   * Exact first, stop on a hit, would collapse the list to a single row the moment the typed
//     string equals any username: typing "sam" would show only "sam" and hide "sammy" and "samuel",
//     and the list would jump around mid-word.
//
//   * Exact only as a fallback when the prefix search returns nothing misses the case this issue is
//     about. Type "sam" while "sammy" and "samuel" are public and "sam" is a new private signup:
//     the prefix list is non-empty, so the fallback never runs and the person whose name was typed
//     in full is the one row missing. "The prefix returned nothing" is a different condition from
//     "the exact match is absent", and only the second one is the bug.
//
// So: no short-circuit, one round trip's latency rather than two, and the exact hit de-duplicated
// against the prefix list. While the user is typing a prefix of somebody else's name the exact
// lookup returns no rows and the list is exactly what it is today.

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 30;

/**
 * Whether an exact lookup can possibly match. Usernames are 3 to 30 characters (`username_length`),
 * so anything outside that range cannot be one and the round trip is skipped. The RPC returns no
 * rows for these inputs as well; this only avoids asking.
 */
export function shouldLookupExactUsername(query: string): boolean {
  const length = query.trim().length;
  return length >= USERNAME_MIN_LENGTH && length <= USERNAME_MAX_LENGTH;
}

/**
 * Merge the exact-username result into the prefix results.
 *
 * - `excludedIds` is self and everyone already a friend: neither belongs in an add-friend list.
 *   The RPC already excludes self; friends are filtered here, as the prefix results always were.
 * - The exact hit is pinned first because the user typed that whole name, and de-duplicated by id so
 *   a public profile found by both lookups appears once.
 */
export function combineSearchResults<T extends { id: string }>(
  exactRows: readonly T[] | null | undefined,
  prefixRows: readonly T[] | null | undefined,
  excludedIds: Iterable<string> = []
): T[] {
  const excluded = new Set(excludedIds);

  const prefix = (prefixRows ?? []).filter((row) => !excluded.has(row.id));
  const exactHit = (exactRows ?? []).find((row) => !excluded.has(row.id));

  if (!exactHit) return prefix;

  return [exactHit, ...prefix.filter((row) => row.id !== exactHit.id)];
}
