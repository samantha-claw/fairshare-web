/** @type {import('next').NextConfig} */
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./i18n/request.ts');

// #32: security headers. The Content-Security-Policy is not here on purpose - it carries a nonce
// that has to be different on every response, so it is built and attached in middleware.ts
// (lib/security-headers.ts). These five do not vary per request, and setting them here covers every
// response including the static files the middleware matcher skips.
//
// Strict-Transport-Security has no `preload` token: submitting a domain to the browser preload list
// is a one-way commitment the owner makes outside this repo, and a header in the code should not
// make it on their behalf.
const SECURITY_HEADERS = [
  {
    key: 'Strict-Transport-Security',
    value: 'max-age=63072000; includeSubDomains',
  },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  {
    key: 'Permissions-Policy',
    // camera is allowed for this origin because the QR scanner in
    // components/modals/qr/qr-scanner-modal.tsx needs it; nothing else is used.
    value: 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()',
  },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,

  // #97, interim hardening. This app never imports `next/image` - the three image surfaces
  // (`profile-header.tsx`, `all-expenses-modal.tsx`, `components/ui/avatar.tsx`) use raw <img> tags -
  // so the optimizer behind `/_next/image` serves nothing here, and an endpoint that accepts a remote
  // URL and fetches it server-side is surface with no consumer. With `unoptimized` set, next-server
  // answers 404 for that route instead of proxying.
  //
  // This is a switch, not a fix. The handler that fetches a caller-supplied URL is still compiled
  // into next@14.2.35, and this flag is one config line away from being removed - by a future
  // `images` edit, by a template copied in, or by someone who needs `next/image` and flips it back.
  // The upgrade that removes the handler is the fix; this is what stops the endpoint answering in
  // the meantime, and it should be read as interim.
  images: {
    unoptimized: true,
  },

  async headers() {
    return [
      {
        source: '/(.*)',
        headers: SECURITY_HEADERS,
      },
    ];
  },
};

export default withNextIntl(nextConfig);
