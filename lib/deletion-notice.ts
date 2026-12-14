// #226 — a deletion whose avatar cleanup failed signs the user out, so the warning has to travel with
// them to the signed-out view rather than sit in a toast that disappears with the session.
//
// It is a one-shot marker, not a route parameter: the login screen consumes it once, so a refresh does
// not keep showing a warning about something that already happened.

const AVATAR_LEFT_KEY = "fairshare.deletion.avatar-left";

export function markAvatarLeftAfterDeletion(): void {
  try {
    sessionStorage.setItem(AVATAR_LEFT_KEY, "1");
  } catch {
    // Storage can be unavailable (private modes, blocked cookies). The deletion stands; only the
    // banner is lost, and nothing here may fail the flow over it.
  }
}

export function consumeAvatarLeftNotice(): boolean {
  try {
    const present = sessionStorage.getItem(AVATAR_LEFT_KEY) === "1";
    if (present) sessionStorage.removeItem(AVATAR_LEFT_KEY);
    return present;
  } catch {
    return false;
  }
}
