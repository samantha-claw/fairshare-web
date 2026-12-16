import createMiddleware from "next-intl/middleware";
import { routing } from "./i18n/routing";

// #31: there used to be an in-memory rate limiter here - 10 requests a minute per IP for paths
// containing /login, /register or /forgot-password. It could not slow down a single auth attempt:
// sign-in and sign-up go from the browser straight to the Supabase auth domain and never pass
// through this function, so only the HTML page load was counted. On serverless each instance kept
// its own map, so the limit was per instance rather than per user, and the map kept an entry for
// every IP it had ever seen. What is left is the locale routing this file exists for; brute-force
// protection belongs to the auth provider's own rate limits, which do see every attempt.

const intlMiddleware = createMiddleware(routing);

export async function middleware(request: any) {
  // Locale routing only. Anything that needs to count or refuse a request belongs where the
  // request actually lands, not here.
  return intlMiddleware(request);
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
