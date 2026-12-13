// #29: the one place that decides whether a post-sign-in redirect target is safe.
//
// Both auth readers (`hooks/use-auth.ts` sign-in and sign-up) used to accept any value starting with
// "/", which let `//evil.example` and `/\evil.example` through: Next treats both as an external URL, so
// a link to the real login page bounced the user to an attacker's page right after a successful
// sign-in. Requiring a leading slash is the bug, not the check, so the rule lives here once and every
// reader calls it.
//
// The rule: a single leading slash, no scheme, no protocol-relative form, no backslash, no control
// characters, and the value must still resolve to the app's own origin. Anything else falls back to
// the dashboard, so a hostile link costs the visitor nothing but the redirect they wanted.

export const DEFAULT_POST_AUTH_PATH = "/dashboard";

// A placeholder origin: only the comparison matters, never the host itself.
const PROBE_ORIGIN = "http://localhost";

// Tabs and newlines are stripped by the URL parser before it reads the host, so "/\t//evil.example"
// resolves to evil.example. They are rejected outright instead of being resolved.
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

function isSafeRelativePath(value: string): boolean {
  // No scheme, and not a bare relative path: a target must be an app path.
  if (!value.startsWith("/")) return false;

  // Protocol-relative: the browser reads "//host" and "/\host" as another origin.
  if (value.startsWith("//") || value.startsWith("/\\")) return false;

  // A backslash anywhere is read as a slash by browsers.
  if (value.includes("\\")) return false;

  if (CONTROL_CHARS.test(value)) return false;

  // Last line of defence: resolve it and require the result to stay on this origin.
  try {
    const resolved = new URL(value, PROBE_ORIGIN);
    if (resolved.protocol !== "http:") return false;
    if (resolved.origin !== PROBE_ORIGIN) return false;
  } catch {
    return false;
  }

  return true;
}

/**
 * Return `raw` when it is a same-origin app path, otherwise `fallback`.
 *
 * The value is returned unchanged, so a query string survives: the invite hop from #45
 * (`/join?id=<uuid>&token=<uuid>`) has to round-trip through the login page or every signed-out
 * invitee loses their invite.
 */
export function safeNextPath(raw: unknown, fallback: string = DEFAULT_POST_AUTH_PATH): string {
  if (typeof raw !== "string") return fallback;

  const candidate = raw.trim();
  if (!candidate) return fallback;
  if (!isSafeRelativePath(candidate)) return fallback;

  // A value that only turns dangerous after one round of decoding is refused too: "/%2F%2Fevil.example"
  // is same-origin as written, but any layer that decodes it once would then hand a protocol-relative
  // URL to the browser.
  let decoded = candidate;
  try {
    decoded = decodeURIComponent(candidate);
  } catch {
    // Malformed escape: the value is already rejected by the checks above, so leave it encoded.
  }
  if (decoded !== candidate && !isSafeRelativePath(decoded)) return fallback;

  return candidate;
}
