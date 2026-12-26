import type { Viewport } from "next";
import { Inter, IBM_Plex_Sans_Arabic, IBM_Plex_Mono } from "next/font/google";
import { headers } from "next/headers";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { ToastProvider } from "@/providers/toast-provider";
import { ThemeProvider } from "@/providers/theme-provider";
import { PwaInstallRegistrar } from "@/components/pwa/pwa-install";
import { NONCE_HEADER } from "@/lib/security-headers";
import "./globals.css";
import { directionFor } from "@/lib/direction";
import {
  MONEY_HIDDEN_ATTRIBUTE,
  MONEY_VISIBILITY_STORAGE_KEY,
  moneyHiddenRule,
} from "@/lib/money-visibility";

// #170, step two. `viewportFit: "cover"` is what makes `env(safe-area-inset-*)` resolve to anything
// but 0 on iOS, and it is deliberately the second commit: `cover` also lets the page draw into the
// status bar and the home-indicator area, so it is only safe once every shell that draws at the top
// reserves the top inset - the previous commit. Adding it first is what puts a header behind the
// clock. The closing verification is a real install: an iPhone, Add to Home Screen on the preview,
// open the dashboard, the landing page and an auth screen, and look for a header under the status
// bar rather than a spacing difference.
export const viewport: Viewport = { viewportFit: "cover" };

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const ibmPlexArabic = IBM_Plex_Sans_Arabic({
  weight: ["400", "500", "600", "700"],
  subsets: ["arabic"],
  variable: "--font-arabic",
});
// #664: the theme's `--font-mono` read `var(--font-geist-mono)`, and nothing ever defined that
// variable - this file loaded Inter and IBM Plex Sans Arabic only. An undefined variable makes the
// declaration invalid at computed-value time, so `font-mono` was dropped in both locales: every money
// figure painted the text face, and the rule that was supposed to keep the amount input monospace in
// Arabic had nothing to point at. A real mono face, loaded here and named by the theme's own token.
// IBM Plex Mono rather than a Geist face because this Next version's font data carries IBM Plex Mono
// and the app already ships IBM Plex Sans Arabic, so the two come from the same family.
const ibmPlexMono = IBM_Plex_Mono({
  weight: ["400", "500", "600", "700"],
  subsets: ["latin"],
  variable: "--font-plex-mono",
});

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const locale = await getLocale();
  const messages = await getMessages();
  // #503: one source for the direction, shared with the Radix provider in app/[locale]/layout.tsx.
  const dir = directionFor(locale);
  const isRtl = dir === "rtl";
  // #32: the nonce middleware.ts generated for this response. Every inline script below has to carry
  // it, because the CSP's script-src has no 'unsafe-inline'. A script added here without it is
  // silently blocked by the browser, which is why tests/security-headers-middleware.test.ts counts
  // the inline scripts against the nonces.
  const nonce = headers().get(NONCE_HEADER) ?? undefined;

  return (
    <html
      lang={locale}
      dir={dir}
      suppressHydrationWarning
      className={`${inter.variable} ${ibmPlexArabic.variable} ${ibmPlexMono.variable} ${isRtl ? "font-arabic" : ""}`}
    >
      <head>
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem('theme');var d=window.matchMedia('(prefers-color-scheme: dark)').matches;if(t==='dark'||(t===null&&d)){document.documentElement.classList.add('dark');}}catch(e){}})();`,
          }}
        />
        {/* #282 finding 2: the money-visibility preference is applied before first paint. React reads
            the same value when it hydrates, but that is a frame too late - a stored "hidden" would paint
            the balances visible first, which is precisely the leak the control exists to prevent. The
            attribute is what the stylesheet keys on; the server render stays visible, so a reader who
            never chose anything is not handed a hidden screen. Same nonce as the scripts beside it,
            because the CSP has no 'unsafe-inline'. */}
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{
            // The key is interpolated from the same constant the hook reads and writes, so renaming it
            // changes both or fails to build. A literal here would drift silently: the script would read
            // a key nothing writes, and the money would paint for a frame with no test failing.
            __html: `(function(){try{if(localStorage.getItem(${JSON.stringify(MONEY_VISIBILITY_STORAGE_KEY)})==='hidden'){document.documentElement.setAttribute(${JSON.stringify(MONEY_HIDDEN_ATTRIBUTE)},'');}}catch(e){}})();`,
          }}
        />
        {/* The hiding rule, built from the same attribute name the script above sets: a rename moves both
            or fails to build, where a literal here would leave a selector that matches nothing and money
            that stays on screen. The style element carries the nonce like the scripts beside it. */}
        <style nonce={nonce} dangerouslySetInnerHTML={{ __html: moneyHiddenRule() }} />
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html: `(function(){window.__fairshareInstallPrompt=null;window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__fairshareInstallPrompt=e;window.dispatchEvent(new Event('fairshare:installprompt'));});window.addEventListener('appinstalled',function(){window.__fairshareInstallPrompt=null;window.dispatchEvent(new Event('fairshare:installprompt'));});})();`,
          }}
        />
        <link
          href="https://fonts.googleapis.com/icon?family=Material+Icons+Outlined"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen bg-surface text-text-primary antialiased">
        <NextIntlClientProvider messages={messages}>
          <PwaInstallRegistrar />
          <ThemeProvider>
            <ToastProvider>{children}</ToastProvider>
          </ThemeProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
