// #226 — deleting an account also has to remove the uploaded avatar object, and the two steps have a
// fixed order: the storage call needs the caller's session, and once the account is gone that session
// can no longer delete anything. The database cannot do this itself (Supabase refuses a direct delete
// on its storage tables), so the removal is the app's.
//
// Everything that decides what happened lives here, in one function, so the flow reads top to bottom
// and the ordering can be changed in one place.

export const AVATAR_BUCKET = "avatars";

/** The object name `use-profile-edit` uploads to: one constant path per user, upserted in place. */
export function avatarObjectPath(userId: string): string {
  return `${userId}/profile_image`;
}

/** The object path inside the bucket, from a public URL: `.../storage/v1/object/public/avatars/<path>`. */
export function avatarPathFromPublicUrl(avatarUrl: string | null | undefined): string | null {
  if (!avatarUrl || !avatarUrl.trim()) return null;
  try {
    const url = new URL(avatarUrl);
    const marker = "/avatars/";
    const at = url.pathname.indexOf(marker);
    if (at === -1) return null;
    const path = decodeURIComponent(url.pathname.slice(at + marker.length));
    return path.length > 0 ? path : null;
  } catch {
    return null;
  }
}

/**
 * The single object to ask storage to remove, from the reference read **before** the deletion runs.
 *
 * The deletion anonymises the profile and clears `avatar_url`, so this value only exists beforehand.
 * The reference is the only evidence of what was actually uploaded, so it is the only thing we remove:
 * no computed key, no enumeration, no guessing at older conventions. A reference that does not resolve
 * to an object in the `avatars` bucket, or that resolves to a path outside the caller's own folder, is
 * not something this code will touch, so it returns null and nothing is removed.
 */
export function resolveAvatarPath(
  userId: string,
  avatarUrl: string | null | undefined
): string | null {
  if (!avatarUrl || !avatarUrl.trim()) return null;
  const path = avatarPathFromPublicUrl(avatarUrl);
  if (!path) return null;
  if (!path.startsWith(`${userId}/`)) return null;
  return path;
}

/**
 * Storage answers a removal of a key that is not there with NoSuchKey. That means "already gone" only
 * for an object-scoped answer: a bucket-level failure ("Bucket not found") also reads like a 404 but
 * says nothing about the object, and swallowing it would report a total removal failure as a clean
 * deletion.
 */
export function isAlreadyGone(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const message = (error as { message?: unknown }).message;
  if (typeof message !== "string") return false;
  if (/bucket/i.test(message)) return false;
  return /NoSuchKey/i.test(message) || /specified key does not exist/i.test(message);
}

export type DeletionOutcome =
  | { status: "not-started"; error: unknown }
  | { status: "refused"; error: unknown }
  | { status: "unconfirmed"; error: unknown }
  | { status: "deleted"; avatarRemoved: boolean }
  | { status: "deleted-avatar-left"; error: unknown };

export interface DeletionSteps {
  /**
   * Reads the avatar reference while the account still exists. `error` means "could not read", which
   * is not the same as "there is no photo": once the account is deleted the key is unrecoverable, so a
   * failed read stops the flow before anything is deleted.
   */
  readAvatarPath: () => Promise<{ path: string | null; error: unknown | null }>;
  /** `delete_my_account`: rechecks eligibility and anonymises the profile in place. */
  deleteAccount: () => Promise<{ error?: unknown; status?: number }>;
  /**
   * `storage.remove` for the caller's own avatar object. `removed` is true only when the answer shows
   * the object is not there any more; an answer we do not recognise is not a removal.
   */
  removeAvatar: (path: string) => Promise<{ error: unknown | null; removed: boolean }>;
}

/**
 * A refusal is a Postgres error the server actually returned, which is why it carries a SQLSTATE in
 * `code`. Anything without one — a lost response, a timeout, a 5xx with no body — is not a refusal:
 * nothing proves the transaction did not commit, so it must not be reported as "your account is
 * intact".
 */
function isRefusal(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && code.length > 0;
}

/**
 * not-started:         the reference could not be read, so the request was never sent. That is a
 *                      known failure, not an unknown one: the account is untouched.
 * refused:             the server said no. Nothing was deleted, so nothing else runs.
 * unconfirmed:         no usable answer, including "we could not read the avatar reference". The
 *                      deletion may or may not have committed, so neither the refusal copy nor the
 *                      success path is true.
 * deleted:             the RPC answered 204, so the transaction committed; the object is gone if there
 *                      was one to remove.
 * deleted-avatar-left: committed, but the picture is still there or its state is unknown. A distinct
 *                      outcome because it must never be reported as a clean deletion.
 */
export async function runDeletionFlow(steps: DeletionSteps): Promise<DeletionOutcome> {
  // Before anything is deleted: if the reference cannot be read now, it can never be read.
  let reference: { path: string | null; error: unknown | null };
  try {
    reference = await steps.readAvatarPath();
  } catch (error) {
    return { status: "not-started", error };
  }
  if (reference.error) return { status: "not-started", error: reference.error };

  let response: { error?: unknown; status?: number };
  try {
    response = await steps.deleteAccount();
  } catch (error) {
    // A throw is exactly the ambiguous case: the request may have reached the server and committed.
    return { status: "unconfirmed", error };
  }

  if (response?.error) {
    return isRefusal(response.error)
      ? { status: "refused", error: response.error }
      : { status: "unconfirmed", error: response.error };
  }

  // PostgREST answers a successful void RPC with 204 and no body. Anything else is not proof that the
  // deletion committed, however clean it looks.
  if (response?.status !== 204) {
    return { status: "unconfirmed", error: null };
  }

  // No reference means there is no current photo to remove. It is not a claim that no object exists.
  if (!reference.path) return { status: "deleted", avatarRemoved: false };

  const removal = await steps.removeAvatar(reference.path);
  if (removal.error) return { status: "deleted-avatar-left", error: removal.error };
  if (!removal.removed) return { status: "deleted-avatar-left", error: null };

  return { status: "deleted", avatarRemoved: true };
}
