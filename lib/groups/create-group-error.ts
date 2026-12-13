// #40 — group creation failures reach the create page as codes, not sentences.
//
// The page prints `errors.general` as it comes, so a literal from the hook would be English on /ar.
// The hook returns one of these codes and the page asks this module for the sentence, the same way the
// profile edit page translates USERNAME_TAKEN.
export const GROUP_MEMBERS_FAILED = "group-members-failed";
export const GROUP_CLEANUP_FAILED = "group-cleanup-failed";
export const GROUP_OUTCOME_UNCONFIRMED = "group-outcome-unconfirmed";

/**
 * The sentence to show for a creation failure, or the value itself when it is not one of ours.
 *
 * `GROUP_OUTCOME_UNCONFIRMED` exists because a transport failure resolves rather than rejects, so the
 * members write may have committed on the server before the connection dropped. That message asserts
 * nothing about whether the group exists; the other two only fire on an outcome the code established.
 *
 * The second half matters: the same slot carries provider messages from the group insert, and
 * returning an empty string here would swallow them. Anything unrecognised passes through untouched.
 */
export function createGroupErrorLabel(
  code: string,
  translate: (key: string) => string
): string {
  if (code === GROUP_MEMBERS_FAILED) return translate("groups.createMembersFailed");
  if (code === GROUP_CLEANUP_FAILED) return translate("groups.createCleanupFailed");
  if (code === GROUP_OUTCOME_UNCONFIRMED) return translate("groups.createOutcomeUnconfirmed");
  return code;
}
