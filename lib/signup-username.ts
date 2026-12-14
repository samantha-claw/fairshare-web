// localStorage also works when email confirmation opens in another tab. Only the
// authenticated account with the matching ID can consume its pending notice.
const KEY = "fairshare:signup-username";
const keyFor = (userId: string) => `${KEY}:${userId}`;

export function rememberSignupUsername(userId: string, username: string): void {
  if (!userId || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(keyFor(userId), username.trim().toLowerCase());
  } catch {
    // Storage may be unavailable; signup still succeeds.
  }
}

export function takeSignupUsername(userId: string): string | null {
  if (!userId || typeof window === "undefined") return null;
  try {
    const storage = window.localStorage;
    storage.removeItem(KEY); // The old unscoped value cannot safely be assigned to anyone.
    const value = storage.getItem(keyFor(userId));
    if (value !== null) storage.removeItem(keyFor(userId));
    return value;
  } catch {
    return null;
  }
}
