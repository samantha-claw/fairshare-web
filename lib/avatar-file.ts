// What an avatar may be, in one place.
//
// The storage bucket is the thing that actually enforces this: `avatars` carries
// `file_size_limit = 5242880` and `allowed_mime_types` of jpeg, png, webp, gif, heic and heif. The
// client used to accept anything whose `file.type` began with "image/" and the picker offered
// `image/*`, so an SVG or a TIFF was offered, accepted, and then refused by storage with a generic
// save error. The user was told the save failed, not that the file was never allowed.
//
// Keeping the list here rather than inline means the picker and the validator cannot drift: both
// read the same array. It is still a client-side check, so it is a courtesy and not a control - the
// bucket is the control, and this file must never be the reason a request reaches storage that the
// bucket would reject.

/** The bucket's `allowed_mime_types`, in the order a person is most likely to have them. */
export const AVATAR_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/heic",
  "image/heif",
] as const;

/** The bucket's `file_size_limit`, in bytes. */
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;

/** For the file input's `accept`: the same list, as the picker wants it. */
export const AVATAR_ACCEPT = AVATAR_MIME_TYPES.join(",");

export type AvatarFileProblem = "type" | "size" | null;

/**
 * Why a chosen file cannot be an avatar, or null when it can.
 *
 * An empty `file.type` is a refusal, not a pass: some browsers report nothing for a HEIC file they
 * cannot decode, and the bucket would refuse it too. Saying so before the upload is the whole point.
 */
export function validateAvatarFile(file: {
  type: string;
  size: number;
}): AvatarFileProblem {
  if (!(AVATAR_MIME_TYPES as readonly string[]).includes(file.type)) return "type";
  if (file.size > AVATAR_MAX_BYTES) return "size";
  return null;
}
