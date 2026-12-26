// #477 - the refusal every writer on an archived group raises.
//
// `assert_group_active` (20261226020000) raises SQLSTATE `P0256` from the functions that call it, and
// the list is in that migration: add_expense_custom_split, edit_expense_custom_split, delete_expense,
// create_settlement, respond_to_settlement, cancel_settlement, change_group_currency,
// update_group_description, add_member_to_group, remove_member_from_group, reset_group_invite_token,
// revoke_group_invite, join_group_securely and transfer_group_ownership. Its `DETAIL` carries
// `group_id` and `archived_at` so a caller can say something specific instead of printing the
// database's prose.
//
// `guard_group_delete` is NOT on that list: it does not call `assert_group_active`, so a delete of an
// archived group is refused by its own code - `P0254`, the settled-money case - and never by `P0256`.
// That is why the settings hook's delete path checks `P0254` before `P0252` and never looks for
// `P0256`, and why no `P0256` branch exists there: there is nothing for it to catch.

/** The SQLSTATE `assert_group_active` raises for a write against an archived group. */
export const ARCHIVED_GROUP_CODE = "P0256";

/** Whether a PostgREST error is the archived-group refusal. */
export function isArchivedGroupRefusal(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === ARCHIVED_GROUP_CODE;
}
