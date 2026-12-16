// #47: where a hook sends someone whose session is gone.
//
// Five hooks redirected with `router.replace("/login")` from `next/navigation`, which ignores the
// `[locale]` segment: an Arabic user whose session expired on /ar/dashboard/groups/x landed on
// /en/login, in English, with their place lost. Two things were wrong, so both are fixed in one
// place here:
//
//   * the target is now pushed through next-intl's router (see the hooks), which prefixes the
//     active locale;
//   * the page they were on rides along as `?next=`, which is the parameter the password and sign-up
//     readers already honour through `safeNextPath` (#29), so the round trip returns them to where
//     they were instead of the dashboard.
//
// The value is not trusted just because it came from our own hook: it is built from the router's
// pathname plus the current query string, and then passed through the same gate the login page uses,
// so a crafted `?next=` already sitting in the URL cannot be laundered into the redirect.

import { safeNextPath } from "./safe-next";

/** The path the visitor is on, including its query string, as something `?next=` can carry. */
export function currentPathWithSearch(
  pathname: string | null | undefined,
  search: string | null | undefined
): string {
  const path = pathname && pathname.startsWith("/") ? pathname : "/";
  if (!search) return path;
  const query = search.startsWith("?") ? search : `?${search}`;
  return `${path}${query}`;
}

/**
 * The locale-less login path, carrying `next` only when it survives `safeNextPath`.
 *
 * Locale-less on purpose: the caller pushes it through next-intl's router, which adds the locale.
 * `safeNextPath` with an empty fallback means "no usable target" and returns "", which is how this
 * function knows to emit a bare "/login".
 */
export function loginHref(next?: string | null): string {
  const target = safeNextPath(next, "");
  if (!target) return "/login";
  return `/login?next=${encodeURIComponent(target)}`;
}
