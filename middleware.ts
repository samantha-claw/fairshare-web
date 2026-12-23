import createMiddleware from "next-intl/middleware";
import { NextResponse, type NextRequest } from "next/server";
import { routing } from "./i18n/routing";
import { malformedGroupPath } from "./lib/group-path";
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
    url.pathname = `/${malformed.locale}/group-not-found`;
    url.search = "";
    const rewrite = NextResponse.rewrite(url, { status: 404 });
    // next-intl carries the resolved locale to the renderer as request-header overrides on its own
    // response. This rewrite replaces that response, so without copying them the card renders in the
    // default locale under /ar - measured, and what the Arabic wire check caught.
    for (const [name, value] of intlResponse.headers) {
      if (name.startsWith("x-middleware-") || name === "vary") {
        rewrite.headers.set(name, value);
      }
    }
    for (const cookie of intlResponse.cookies.getAll()) {
      rewrite.cookies.set(cookie);
    }
    return setResponseSecurityHeaders(rewrite, nonce, policy);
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
