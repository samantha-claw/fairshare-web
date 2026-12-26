// #477 - the refusal every writer on an archived group raises.
//
// `assert_group_active` (20261226020000) refuses with SQLSTATE `P0256` on every money, membership,
// invite and metadata writer once a group is archived, and its `DETAIL` carries `group_id` and
// `archived_at` so a caller can say something specific instead of printing the database's prose.
//
// It is checked before the delete guard's codes in every path that can see more than one: `P0254` and
// `P0252` describe why a group cannot be deleted, and an archived group is refused by `P0256` before
// either of them is reached. The codes are mutually exclusive, and the first one matched is the one
// that is true.

/** The SQLSTATE `assert_group_active` raises for a write against an archived group. */
export const ARCHIVED_GROUP_CODE = "P0256";

/** Whether a PostgREST error is the archived-group refusal. */
export function isArchivedGroupRefusal(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === ARCHIVED_GROUP_CODE;
}
