// #366 — the username availability question, in one place.
//
// The register page has asked this since #62, through the `username_available` RPC: `profiles` is
// readable only by an authenticated role, so a direct select returned zero rows for every name and
// every name read as available. The profile-edit form had no typing-time check at all, so a taken
// name was refused only after pressing save.
//
// The question and the suggestions that answer "taken" are here so the two forms cannot drift into
// two different notions of what is available. The state machines stay in their hooks.
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * The username alphabet, written once (#373). Every rule below is built from this string, so the
 * signup form, the profile form, the zod schemas and the input sanitiser cannot drift apart: before
 * this, the same character class was written out in seven files and the only thing keeping them
 * together was that nobody had edited one of them.
 */
export const USERNAME_CHARSET_CLASS = "a-z0-9_";

/** The alphabet alone, for the zod schemas that enforce the length bound with `.min()` and `.max()`. */
export const USERNAME_CHARSET = new RegExp(`^[${USERNAME_CHARSET_CLASS}]+$`);

/** Lowercase letters, numbers and underscores, 3 to 30 - the rule both forms enforce. */
export const USERNAME_PATTERN = new RegExp(`^[${USERNAME_CHARSET_CLASS}]{3,30}$`);

/** Anything outside the alphabet, for the register form's as-you-type sanitiser. */
export const USERNAME_STRIP = new RegExp(`[^${USERNAME_CHARSET_CLASS}]`, "g");

/** What the server says about a name: true, false, or null when it could not be answered. */
export async function checkUsernameAvailable(
  supabase: SupabaseClient,
  username: string
): Promise<boolean | null> {
  const { data, error } = await supabase.rpc("username_available", { _username: username });
  if (error || typeof data !== "boolean") return null;
  return data;
}

/**
 * Free alternatives for a taken name, asked one candidate at a time.
 *
 * Reading `profiles.username` in bulk was the other blind query, and it would have been a way to
 * enumerate usernames the moment any policy let it through. Six candidates, three kept: enough to
 * offer a choice without turning a keystroke into a burst of calls.
 */
export async function suggestUsernames(
  supabase: SupabaseClient,
  username: string,
  generate: (base: string) => string[]
): Promise<string[]> {
  const candidates = generate(username).slice(0, 6);
  const answers = await Promise.all(
    candidates.map((candidate) => supabase.rpc("username_available", { _username: candidate }))
  );
  return candidates
    .filter((_, index) => answers[index]?.data === true && !answers[index]?.error)
    .slice(0, 3);
}
