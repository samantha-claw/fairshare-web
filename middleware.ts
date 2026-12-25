import createMiddleware from "next-intl/middleware";
import { NextResponse, type NextRequest } from "next/server";
import { routing } from "./i18n/routing";
import { markGroupNotFound } from "./lib/group-404";
import { malformedGroupPath, wellFormedGroupPath } from "./lib/group-path";
import { carryLocaleOnto } from "./lib/middleware-locale-carry";
import {
  buildContentSecurityPolicy,
  generateNonce,
  setRequestSecurityHeaders,
  setResponseSecurityHeaders,
} from "./lib/security-headers";

// #31: there used to be an in-memory rate limiter here - 10 requests a minute per IP for paths
// containing /login, /register or /forgot-password. It could not slow down a single auth attempt:
// sign-in and sign-up go from the browser straight to the Supabase auth domain and never pass
// through this function, so only the HTML page load was counted. On serverless each instance kept
// its own map, so the limit was per instance rather than per user, and the map kept an entry for
// every IP it had ever seen. What is left is the locale routing this file exists for; brute-force
// protection belongs to the auth provider's own rate limits, which do see every attempt.

const intlMiddleware = createMiddleware(routing);

export async function middleware(request: NextRequest) {
  // #32: a nonce per request, so the CSP can refuse inline scripts without 'unsafe-inline'. The
  // other security headers are static and come from next.config.mjs.
  const nonce = generateNonce();
  const policy = buildContentSecurityPolicy({
    nonce,
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    isDev: process.env.NODE_ENV !== "production",
    // #538: the PDF export compiles WASM in the browser, and the export button renders on the group
    // page only. The same matcher #460 uses decides it, rather than a second path regex that could
    // drift from the first. A malformed group path is null here and gets no token, which is right:
    // it is rewritten to a card with no export button on it.
    allowWasm: wellFormedGroupPath(request.nextUrl.pathname) !== null,
  });

  // On the request first: the intl middleware copies this request's headers into the request it
  // forwards, and Next stamps the inline scripts it renders with the nonce it finds in the request's
  // own CSP header. Moving this after the call below leaves every page without a usable nonce.
  setRequestSecurityHeaders(request, nonce, policy);

  // Locale routing only. Anything that needs to count or refuse a request belongs where the
  // request actually lands, not here.
  //
  // It runs before the #460 check below because it is what resolves the request's locale: it reads
  // the `[locale]` segment and puts that locale on the request headers the page renders with. A
  // rewrite that skipped it rendered the card in English under /ar, which the Arabic wire check
  // caught.
  const intlResponse = intlMiddleware(request);

  // #460 — a malformed group id is settled before the route renders, because on Next 14 a
  // notFound() inside [locale] still answers 200 (the note in app/not-found.tsx). The rewrite is the
  // only shape measured to carry a real status; the target route renders #160's card in the
  // request's own locale. Only the id's shape is checked, so no read and no false 404 on a real
  // group: a well-formed id that does not exist keeps the page's own check and its 200 for now.
  const malformed = malformedGroupPath(request.nextUrl.pathname);
  if (malformed) {
    const url = request.nextUrl.clone();
    // A path with no route on purpose: with `status: 404` Next answers from the not-found boundary
    // whatever this points at, and a route here would only be a page nobody sees (measured on
    // a0bd18e - the rewrite rendered the generic card, not the route it named).
    url.pathname = `/${malformed.locale}/_group-not-found`;
    url.search = "";
    const rewrite = NextResponse.rewrite(url, { status: 404 });
    // #460 — the rewrite replaces the intl response, so the locale it resolved has to come with it,
    // and the boundary has to be told which card to render. Both go on the rewrite's request-header
    // overrides; the copy lives in lib/ so it can be tested against real NextResponse objects.
    return setResponseSecurityHeaders(
      markGroupNotFound(carryLocaleOnto(rewrite, intlResponse)),
      nonce,
      policy
    );
  }

  // #460 - a well-formed group id is the layout's to decide: it reads the row with the user's own
  // session and calls notFound() on a miss, so the status stays with the read. The card is this
  // file's business, because the not-found boundary cannot tell a group path from any other 404
  // without being told. Marking the request here is what keeps the way out pointing at the user's
  // groups rather than the marketing home - the same mark the rewrite above uses, on the request
  // that render will actually see.
  if (wellFormedGroupPath(request.nextUrl.pathname)) {
    return setResponseSecurityHeaders(markGroupNotFound(intlResponse), nonce, policy);
  }

  return setResponseSecurityHeaders(intlResponse, nonce, policy);
}

export const config = {
  matcher: [
    // Match all pathnames except for
    // - … if the request starts with _next/static (static files)
    // - … if the request starts with _next/image (image optimization)
    // - … if the request starts with favicon.ico (favicon)
    // - … if the request starts with known file extensions
    "/((?!_next/static|_next/image|favicon.ico|fonts/ibm-plex-sans-arabic/|manifest\\.json$|pwa-worker\\.js$|pwa/offline-(?:en|ar)\\.html$|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
