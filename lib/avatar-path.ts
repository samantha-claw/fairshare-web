// #33 + #241 — where an avatar object lives, and which objects the app is allowed to delete.
//
// #241: the upload path used to be the constant `<uid>/profile_image`, so a new photo replaced the
// bytes the profile already pointed at. A save whose profile update then failed told the user nothing
// had changed while everyone else was already seeing the new picture. A key per upload removes the
// overwrite: the old object keeps its bytes until the profile has moved off it, and a failed save
// leaves a new object nobody references rather than a replaced one everybody sees.
//
// #33: the delete path was derived from `profiles.avatar_url`, a column the user writes, so a value
// could point the app's delete at an object that was not the caller's. The column now has a shape
// constraint (#327), but a path under *another* user's prefix in our own bucket still passes it. So
// the app deletes only what sits under the caller's own prefix, and `storage.remove` is never called
// with a path that came from a column or from localStorage without passing this guard.

/** The prefix every object of this user's lives under. */
export function avatarPrefix(uid: string): string {
  return `${uid}/`;
}

/**
 * A fresh object key for one upload. Unique per call, and under the caller's prefix so the storage
 * policy that limits a user to their own folder keeps applying.
 *
 * `crypto.randomUUID` is not available in every browser this app supports, so the fallback is time
 * plus randomness rather than time alone: two uploads in the same millisecond must not collide, or
 * the second would overwrite the first and bring #241 back.
 */
export function newAvatarObjectPath(uid: string, unique?: string): string {
  const name =
    unique ??
    (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
  return `${avatarPrefix(uid)}${name}`;
}

/**
 * The stored path behind a Supabase avatar URL, or null when the picture is not ours (a Google or
 * Gravatar URL) or the URL carries no path. A `?t=` cache-buster from an older upload is ignored,
 * because the path is what storage deletes by.
 */
export function avatarObjectPath(avatarUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(avatarUrl);
  } catch {
    return null;
  }

  // The host, not a substring of the whole URL: `https://supabase.co.evil.example/avatars/<uid>/x`
  // contains "supabase.co" and is not ours. `xyz.supabase.co` and `supabase.co` both are.
  const host = url.hostname.toLowerCase();
  if (host !== "supabase.co" && !host.endsWith(".supabase.co")) return null;

  try {
    const pathParts = url.pathname.split("/avatars/");
    if (pathParts.length < 2 || !pathParts[1]) return null;
    // Decode any URI-encoded characters (e.g. %20 -> space)
    return decodeURIComponent(pathParts[1]);
  } catch {
    return null;
  }
}

/**
 * Whether `path` is an object this user may delete: directly under their own prefix, with a name, and
 * without a `..` segment that would climb back out of it.
 *
 * This is the last line before `storage.remove`. The storage policy is the real boundary, but a
 * request for someone else's object should never leave the browser at all: it turns a policy gap into
 * a broken picture instead of someone else's deleted file.
 */
export function isOwnAvatarObject(path: string | null | undefined, uid: string | null | undefined): path is string {
  if (!path || !uid) return false;
  if (!path.startsWith(avatarPrefix(uid))) return false;

  const name = path.slice(avatarPrefix(uid).length);
  if (!name) return false;
  if (name.includes("..")) return false;
  // A nested key would still be under the prefix, but nothing the app writes is nested, and a
  // tampered value is more likely to be than a real one.
  if (name.includes("/")) return false;

  return true;
}
