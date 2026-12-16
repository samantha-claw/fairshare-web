// #40 — group creation failures reach the create page as codes, not sentences.
//
// The page prints `errors.general` as it comes, so a literal from the hook would be English on /ar.
// The hook returns one of these codes and the page asks this module for the sentence, the same way the
// profile edit page translates USERNAME_TAKEN.
//
// #41 replaced the two client writes with one call to `create_group`, which is a single plpgsql
// transaction. That removed the two failures this module used to carry - a members write that failed
// after the group row landed, and a cleanup delete that could not remove it - because neither can
// happen once the row and its memberships commit or roll back together.
export const GROUP_CREATE_FAILED = "group-create-failed";
export const GROUP_MEMBER_ACCOUNT_DELETED = "group-member-account-deleted";
export const GROUP_OUTCOME_UNCONFIRMED = "group-outcome-unconfirmed";

/**
 * The sentence to show for a creation failure, or the value itself when it is not one of ours.
 *
 * `GROUP_OUTCOME_UNCONFIRMED` exists because a transport failure resolves rather than rejects, so the
 * write may have committed on the server before the connection dropped. That message asserts nothing
 * about whether the group exists; the other two only fire on an answer the database gave.
 *
 * The second half matters: anything unrecognised passes through untouched rather than being swallowed.
 */
export function createGroupErrorLabel(
  code: string,
  translate: (key: string) => string
): string {
  if (code === GROUP_CREATE_FAILED) return translate("groups.createFailed");
  if (code === GROUP_MEMBER_ACCOUNT_DELETED) return translate("groups.createMemberDeletedAccount");
  if (code === GROUP_OUTCOME_UNCONFIRMED) return translate("groups.createOutcomeUnconfirmed");
  return code;
}
