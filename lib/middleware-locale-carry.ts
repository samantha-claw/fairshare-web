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

/**
 * The only headers that may travel from the intl response onto the rewrite: the override list, one
 * value header per override, and the negotiation header that keeps a cache from serving one locale
 * to the other.
 *
 * A prefix match over `x-middleware-*` is what shipped in #482, and it carried `x-middleware-next: 1`
 * with it. On a local build the rewrite still wins; at the edge `x-middleware-next` wins, Next
 * continues to the original path, finds no route, and renders the root not-found with the 404 - the
 * generic card the deployment showed while the unit tests and the wire status check were green. So
 * the copy is a whitelist: anything not named here stays behind, including `x-middleware-next`,
 * `x-middleware-rewrite` and `x-middleware-redirect`.
 */
const CARRIED_HEADERS = new Set(["x-middleware-override-headers", "vary"]);

/** Each override next-intl sets travels as `x-middleware-request-<name>`. */
const CARRIED_PREFIX = "x-middleware-request-";

/**
 * Copy the locale-carrying headers and cookies from the intl response onto the rewrite, and return
 * the rewrite so the caller cannot accidentally return the wrong one.
 *
 * `vary` comes along because the intl response sets it for the locale negotiation, and a rewrite
 * that drops it makes a cached response serve one locale to the other.
 */
export function carryLocaleOnto(target: NextResponse, source: NextResponse): NextResponse {
  for (const [name, value] of source.headers) {
    if (CARRIED_HEADERS.has(name) || name.startsWith(CARRIED_PREFIX)) {
      target.headers.set(name, value);
    }
  }
  for (const cookie of source.cookies.getAll()) {
    target.cookies.set(cookie);
  }
  return target;
}
