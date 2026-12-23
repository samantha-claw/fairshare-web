import type { NextResponse } from "next/server";

// #460 — next-intl resolves the request's locale and hands it to the renderer as request-header
// overrides (`x-middleware-override-headers` plus one `x-middleware-request-*` per header) and a
// locale cookie, all carried on its own response. A rewrite replaces that response, so without this
// the 404 card renders in the default locale: measured, `/ar/dashboard/groups/nope` answered 404
// with `lang="en" dir="ltr"` and the English card, and only the Arabic wire check caught it.
//
// It lives here rather than inline in middleware.ts so the copy can be exercised against real
// NextResponse objects: deleting either loop has to fail a test, and a source assertion alone would
// only say the code still looks a certain way.

/** The headers next-intl puts on its response to describe the request the render should see. */
const CARRIED_PREFIX = "x-middleware-";

/**
 * Copy the locale-carrying headers and cookies from the intl response onto the rewrite, and return
 * the rewrite so the caller cannot accidentally return the wrong one.
 *
 * `vary` comes along because the intl response sets it for the locale negotiation, and a rewrite
 * that drops it makes a cached response serve one locale to the other.
 */
export function carryLocaleOnto(target: NextResponse, source: NextResponse): NextResponse {
  for (const [name, value] of source.headers) {
    if (name.startsWith(CARRIED_PREFIX) || name === "vary") {
      target.headers.set(name, value);
    }
  }
  for (const cookie of source.cookies.getAll()) {
    target.cookies.set(cookie);
  }
  return target;
}
