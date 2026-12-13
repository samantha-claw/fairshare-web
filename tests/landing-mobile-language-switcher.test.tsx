// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import fs from "node:fs";
import path from "node:path";

// #25: the landing page's desktop row carries the language switcher, and the mobile menu did not,
// so a phone visitor had no way to change language without leaving the page. The assertion is
// scoped to the mobile menu on purpose: the desktop copy of the switcher is always in the DOM
// (hidden by CSS at this width), so a page-wide query would pass without the fix.

const h = vi.hoisted(() => ({ pathname: "/en" }));

vi.mock("next/navigation", () => ({
  usePathname: () => h.pathname,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href, ...rest }: { children: React.ReactNode; href: string; className?: string }) => (
    <a href={typeof href === "string" ? href : "#"} {...rest}>
      {children}
    </a>
  ),
  usePathname: () => h.pathname,
}));

vi.mock("@/components/pwa/pwa-install", () => ({
  PwaInstallButton: () => <button type="button">Install</button>,
  PwaInstallRegistrar: () => null,
}));

import { HeroSection } from "@/components/landing/hero-section";

const messagesFor = (locale: string) =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), `messages/${locale}.json`), "utf8"));

afterEach(cleanup);

describe("#25 landing mobile menu", () => {
  for (const locale of ["en", "ar"] as const) {
    it(`offers the language switcher inside the ${locale} mobile menu`, () => {
      h.pathname = `/${locale}`;
      const messages = messagesFor(locale);
      render(
        <NextIntlClientProvider locale={locale} messages={messages}>
          <HeroSection />
        </NextIntlClientProvider>
      );

      const menu = document.getElementById("mobile-menu");
      expect(menu).toBeTruthy();

      const openLabel = messages.landing.nav.openMenu;
      const toggle = screen.getByRole("button", { name: openLabel });
      fireEvent.click(toggle);

      const switchTo = menu!.querySelector("a[aria-label]");
      expect(switchTo).toBeTruthy();
      const label = switchTo!.getAttribute("aria-label") ?? "";
      const expectedLanguage = locale === "en" ? "العربية" : "English";
      expect(label).toContain(expectedLanguage);

      // and it points at the other locale rather than the current one
      expect(switchTo!.getAttribute("href")).toBe(locale === "en" ? "/ar" : "/en");
    });
  }
});
