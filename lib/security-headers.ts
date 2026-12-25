// #32: the app's Content Security Policy.
//
// The other security headers (HSTS, nosniff, referrer, frame, permissions) do not change between
// requests, so they live in `next.config.mjs`. The CSP cannot live there: it carries a nonce that has
// to differ on every response, so it is built here and attached in `middleware.ts`.
//
// A nonce was chosen over hashes of the two inline scripts in `app/layout.tsx`. A hash list only
// works if every inline script on the page has a hash, and Next renders its own inline scripts
// carrying the streamed RSC payload, whose contents differ page to page. Covering those with hashes
// is not possible, and the only way to allow them otherwise is `'unsafe-inline'`, which makes the
// hashes inert. The nonce also costs nothing here in rendering terms: every route in this app is
// already server-rendered on demand (the build route table has no static route), so reading the
// nonce in the layout changes no route from static to dynamic.

/** Request header carrying the nonce from the middleware to the root layout. */
export const NONCE_HEADER = "x-nonce";

/**
 * Remote origins the policy has to allow.
 *
 * Two kinds live here, and only the first kind is visible in the source:
 *
 *  - hosts the app names itself, which `tests/security-headers-csp.test.ts` finds by scanning the
 *    source for `https://` and fails on when one is missing;
 *  - hosts that arrive in data. `profiles.avatar_url` is written by `handle_new_user()` from the
 *    sign-in provider's picture (`supabase/migrations/20261212230000_handle_new_user_avatar.sql`,
 *    capped in `20261212270000_avatar_url_cap.sql`), so the URL comes from a database column and no
 *    source scan can see it. Those are pinned by `tests/security-headers-avatar-hosts.test.ts`
 *    instead, from avatar URLs as a provider actually issues them.
 */
const REMOTE_IMAGE_ORIGINS = [
  // Group cover images in app/[locale]/dashboard/_components/groups-bento-grid.tsx.
  "https://images.unsplash.com",
  // Fallback friend and profile avatars in friend-card.tsx and friends/add/page.tsx.
  "https://api.dicebear.com",
  // A Google sign-in stores the `picture` claim in profiles.avatar_url, and Google serves those
  // photos from a numbered lh3-lh6.googleusercontent.com subdomain: the app's own rows use lh3, and
  // Google's People API image-sizing page shows lh4. The subdomain varies per account, so this is a
  // wildcard rather than one label.
  "https://*.googleusercontent.com",
];

// THE LIST ABOVE CANNOT BE COMPLETE, AND IS NOT TRYING TO BE. `handle_new_user()` copies
// `raw_user_meta_data->>'avatar_url'` into the column and filters the scheme only, so any https host
// can be stored - a provider nobody has enabled yet, or a value a crafted client sent. An entry is
// added here for a host somebody has actually seen a profile carry (Google's, above); enumerating the
// rest would be a policy that looks complete and is not. The durable fix is upstream of the browser:
// a CHECK on the column, or rehosting avatars on the storage bucket this policy already allows. That
// is tracked with [DB] as part of #33, not here.

const REMOTE_STYLE_ORIGINS = [
  // The Material Icons stylesheet linked in app/layout.tsx.
  "https://fonts.googleapis.com",
];

const REMOTE_FONT_ORIGINS = [
  // The font files that stylesheet pulls in. Inter and IBM Plex Sans Arabic come through
  // next/font/google, which self-hosts them, so this origin is only for the icon font.
  "https://fonts.gstatic.com",
];

export type ContentSecurityPolicyOptions = {
  /** Base64 nonce for this response. It must also be on every inline script on the page. */
  nonce: string;
  /** `NEXT_PUBLIC_SUPABASE_URL`. REST, auth and realtime all go to this host. */
  supabaseUrl?: string | null;
  /** Development adds what HMR needs: eval, and a websocket back to the dev server. */
  isDev?: boolean;
  /**
   * #538: emit `'wasm-unsafe-eval'` for this response.
   *
   * The PDF export compiles WASM in the browser, and a production policy without this token refuses
   * `WebAssembly.instantiate` outright, so the button does nothing a user can see. It is set for the
   * one route that renders the export button rather than app-wide: the token is a relaxation, and a
   * relaxation belongs on the smallest surface that needs it. It is deliberately not
   * `'unsafe-eval'`, which would also permit evaluating JavaScript strings.
   */
  allowWasm?: boolean;
};

type SupabaseOrigins = { http: string | null; ws: string | null };

/**
 * The two origins the app needs for Supabase, derived from the project URL. Realtime runs over a
 * websocket to the same host, and it dies quietly if only the https origin is allowed, so the ws
 * origin is not optional. A local Supabase URL is http, so the ws scheme follows the input rather
 * than being assumed to be `wss`.
 */
export function supabaseOrigins(supabaseUrl?: string | null): SupabaseOrigins {
  if (!supabaseUrl) return { http: null, ws: null };

  try {
    const url = new URL(supabaseUrl);
    if (url.protocol !== "https:" && url.protocol !== "http:") return { http: null, ws: null };
    return {
      http: url.origin,
      ws: `${url.protocol === "https:" ? "wss:" : "ws:"}//${url.host}`,
    };
  } catch {
    return { http: null, ws: null };
  }
}

/** A fresh nonce. 16 bytes is the 128 bits the CSP spec asks for. */
export function generateNonce(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);

  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * The full policy for one response.
 *
 * `script-src` deliberately has no `'unsafe-inline'`: the two inline scripts in `app/layout.tsx`
 * carry the nonce, and Next stamps the same nonce on the scripts it renders itself. `style-src`
 * does need `'unsafe-inline'`, because Next inlines the critical CSS and the app sets inline styles;
 * removing that means moving to nonce-based styling, which is a larger change than this issue.
 */
export function buildContentSecurityPolicy({
  nonce,
  supabaseUrl,
  isDev = false,
  allowWasm = false,
}: ContentSecurityPolicyOptions): string {
  const supabase = supabaseOrigins(supabaseUrl);

  const directives: Array<[string, string[]]> = [
    ["default-src", ["'self'"]],
    ["base-uri", ["'self'"]],
    ["object-src", ["'none'"]],
    ["frame-ancestors", ["'none'"]],
    ["form-action", ["'self'"]],
    [
      "script-src",
      [
        "'self'",
        `'nonce-${nonce}'`,
        ...(isDev ? ["'unsafe-eval'"] : []),
        // #538: the narrow WASM token, never the broad one. `'unsafe-eval'` stays dev-only.
        ...(allowWasm ? ["'wasm-unsafe-eval'"] : []),
      ],
    ],
    ["style-src", ["'self'", "'unsafe-inline'", ...REMOTE_STYLE_ORIGINS]],
    ["font-src", ["'self'", "data:", ...REMOTE_FONT_ORIGINS]],
    [
      "img-src",
      ["'self'", "data:", "blob:", ...(supabase.http ? [supabase.http] : []), ...REMOTE_IMAGE_ORIGINS],
    ],
    [
      "connect-src",
      [
        "'self'",
        ...(supabase.http ? [supabase.http] : []),
        ...(supabase.ws ? [supabase.ws] : []),
        // The dev server's HMR socket. Chrome does not treat a ws: URL as matching 'self'.
        ...(isDev ? ["ws://localhost:*", "ws://127.0.0.1:*"] : []),
      ],
    ],
    // The PWA: manifest.json, pwa-worker.js and the offline pages are all served from this origin.
    ["manifest-src", ["'self'"]],
    ["worker-src", ["'self'"]],
  ];

  return directives.map(([name, values]) => `${name} ${values.join(" ")}`).join("; ");
}

/**
 * Put the nonce and the policy on the request before the intl middleware runs.
 *
 * Both halves matter. The nonce reaches the layout through the forwarded request headers, and Next
 * reads the nonce out of the request's own `Content-Security-Policy` header to stamp the inline
 * scripts it renders. next-intl copies this request's headers into the request it forwards, so the
 * two have to be set on the request object before `intlMiddleware(request)` is called.
 */
export function setRequestSecurityHeaders(
  request: { headers: Headers },
  nonce: string,
  policy: string
): void {
  request.headers.set(NONCE_HEADER, nonce);
  request.headers.set("content-security-policy", policy);
}

/** Put the same policy and nonce on the response the browser receives. */
export function setResponseSecurityHeaders<T extends { headers: Headers }>(
  response: T,
  nonce: string,
  policy: string
): T {
  response.headers.set("content-security-policy", policy);
  response.headers.set(NONCE_HEADER, nonce);
  return response;
}
