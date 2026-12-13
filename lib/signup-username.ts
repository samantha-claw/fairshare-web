// #100 — the trigger may assign a different username than the one typed at signup: a taken name
// gets a suffix derived from the user id (see handle_new_user in
// supabase/migrations/20261211220000_codify_handle_new_user_trigger.sql). Nothing can read the new
// row back before there is a session, so the typed value is kept here and compared on the first
// dashboard load, once.
//
// localStorage rather than sessionStorage because the confirmation email often opens in a new tab,
// and a per-tab store would lose the value there. The read removes the key, so it is compared once
// and never nags again. If the person confirms on another device the key is not there and no notice
// shows: the username is still correct on the profile, only the explanation is missing.
const KEY = "fairshare:signup-username";

export function rememberSignupUsername(username: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, username.trim().toLowerCase());
  } catch {
    // Private mode or a full quota: the notice is a courtesy, not a requirement.
  }
}

export function takeSignupUsername(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const value = window.localStorage.getItem(KEY);
    if (value !== null) window.localStorage.removeItem(KEY);
    return value;
  } catch {
    return null;
  }
}
