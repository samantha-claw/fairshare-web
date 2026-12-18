import createMiddleware from "next-intl/middleware";
import type { NextRequest } from "next/server";
import { routing } from "./i18n/routing";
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
  return setResponseSecurityHeaders(intlMiddleware(request), nonce, policy);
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
