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

/* ── HEIC/HEIF: what the camera produces, and most browsers cannot show ────────── */

/**
 * The formats that are accepted but not displayable everywhere.
 *
 * An iPhone's camera writes HEIC by default, and Safari decodes it - so the person who uploads a
 * selfie sees their own picture while Chrome, Firefox and Android fall back to initials. #345. The
 * bucket still allows these types; the app converts them before they are stored, so the object
 * everybody fetches is a format every browser renders.
 */
export const AVATAR_TRANSCODE_TYPES = ["image/heic", "image/heif"] as const;

/** The longest edge a stored avatar keeps. A profile picture is never drawn larger than this. */
export const AVATAR_MAX_EDGE = 1024;

/** JPEG quality for the conversion. High enough that a face does not show ringing. */
export const AVATAR_JPEG_QUALITY = 0.9;

/** Whether this format is one the app converts before storing. */
export function isAvatarTranscodeType(type: string): boolean {
  return (AVATAR_TRANSCODE_TYPES as readonly string[]).includes(type);
}

export type AvatarPrepareResult =
  | { ok: true; file: File; transcoded: boolean }
  | { ok: false; problem: "type" | "size" | "undecodable" };

/** Decode a blob into something with dimensions. The browser's decoder by default. */
type DecodeFn = (blob: Blob) => Promise<{ width: number; height: number; close?: () => void }>;
/** Encode a decoded image at the given size as a JPEG blob, or null when the browser cannot. */
type EncodeFn = (
  image: { width: number; height: number },
  width: number,
  height: number
) => Promise<Blob | null>;

const browserDecode: DecodeFn = (blob) => createImageBitmap(blob);

async function browserEncode(
  image: { width: number; height: number },
  width: number,
  height: number
): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.drawImage(image as unknown as CanvasImageSource, 0, 0, width, height);
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/jpeg", AVATAR_JPEG_QUALITY);
  });
}

function jpegName(name: string): string {
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  return `${stem || "avatar"}.jpg`;
}

/**
 * What to store for a chosen avatar.
 *
 * A file the app already accepts everywhere is returned as it is, byte for byte: only the formats
 * that are not displayable everywhere are converted, and nothing else is re-encoded. A HEIC/HEIF that
 * this browser cannot decode is refused here rather than stored, because an object nobody can render
 * is worse than a message saying this file cannot be used.
 *
 * The size is checked again after conversion: the input was already under the limit, but the output
 * is what the bucket sees.
 */
export async function prepareAvatarForUpload(
  file: File,
  deps: { decode?: DecodeFn; encode?: EncodeFn } = {}
): Promise<AvatarPrepareResult> {
  if (!isAvatarTranscodeType(file.type)) {
    return { ok: true, file, transcoded: false };
  }

  const decode = deps.decode ?? browserDecode;
  const encode = deps.encode ?? browserEncode;

  let image: { width: number; height: number; close?: () => void };
  try {
    image = await decode(file);
  } catch {
    // No decoder for this format in this browser. Say so about the file, not about the save.
    return { ok: false, problem: "undecodable" };
  }

  try {
    if (!image.width || !image.height) return { ok: false, problem: "undecodable" };
    // Shrink to the longest edge, never enlarge: a small picture stays the size it is.
    const scale = Math.min(1, AVATAR_MAX_EDGE / Math.max(image.width, image.height));
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));

    const blob = await encode(image, width, height);
    if (!blob) return { ok: false, problem: "undecodable" };
    if (blob.size > AVATAR_MAX_BYTES) return { ok: false, problem: "size" };

    return {
      ok: true,
      transcoded: true,
      file: new File([blob], jpegName(file.name), {
        type: "image/jpeg",
        lastModified: file.lastModified,
      }),
    };
  } finally {
    image.close?.();
  }
}
