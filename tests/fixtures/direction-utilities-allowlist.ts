// #502: the classes the guard knows about but cannot fix here, keyed `file:class`.
//
// This is a ratchet, not a parking lot. The guard fails when an entry stops matching a real offender,
// so a fix that forgets to delete its entry cannot leave the list looking current, and every entry has
// to carry a reason and the issue that owns it.
//
// EMPTY as of #510. The sweep closed out the last nine entries: the three files #524 had held -
// `all-expenses-modal.tsx`, `split-selector.tsx` and `profile/edit/page.tsx` - now use the logical
// utilities, and every other area landed in its own batch (auth, dashboard, friends, groups, profile,
// landing, ui primitives). Twelve occurrences across those three files, nine keys.
//
// The object stays, empty, rather than being deleted: the guard needs a place to put an entry with a
// reason when the next one is genuinely out of scope for the PR that finds it, and an empty object is
// the honest statement that nothing is currently allowlisted.
export const DIRECTION_ALLOWLIST: Record<string, string> = {};
