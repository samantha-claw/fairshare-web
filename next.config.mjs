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
