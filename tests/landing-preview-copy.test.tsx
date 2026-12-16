// @vitest-environment jsdom
// #27: the public preview carried invented usage figures — "10K+ / 2M+ / 50+" in the hero and four
// animated counters (10,000 users, 50,000 expenses, 50 countries, $2M) in the impact band, whose
// springs also unwound to 0 whenever the section left the viewport. LEAD's ruling: no invented
// numbers on a public page. These assertions fail if a figure comes back, and the footer assertion
// covers the three placeholder social links that pointed at "#".
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import fs from "node:fs";
import path from "node:path";

const h = vi.hoisted(() => ({ pathname: "/en" }));

vi.mock("next/navigation", () => ({
  usePathname: () => h.pathname,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

vi.mock("@/i18n/navigation", async () => {
  const { forwardRef } = await import("react");
  return {
    Link: forwardRef<HTMLAnchorElement, React.ComponentPropsWithoutRef<"a">>((props, ref) => (
      <a {...props} ref={ref} />
    )),
    usePathname: () => h.pathname,
  };
});

vi.mock("@/components/pwa/pwa-install", () => ({
  PwaInstallButton: () => null,
  PwaInstallRegistrar: () => null,
}));

class NoopIntersectionObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}
(globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver =
  NoopIntersectionObserver;

import { HeroSection } from "@/components/landing/hero-section";
import { StatsSection } from "@/components/landing/stats-section";
import { FooterSection } from "@/components/landing/footer-section";

const messagesFor = (locale: string) =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), `messages/${locale}.json`), "utf8"));

afterEach(cleanup);

describe("#27 no invented usage figures on the public preview", () => {
  for (const locale of ["en", "ar"] as const) {
    it(`keeps the hero and the capability band free of counts in ${locale}`, () => {
      h.pathname = `/${locale}`;
      const messages = messagesFor(locale);

      const hero = render(
        <NextIntlClientProvider locale={locale} messages={messages}>
          <HeroSection />
        </NextIntlClientProvider>
      );
      const heroText = hero.container.textContent ?? "";
      cleanup();

      const band = render(
        <NextIntlClientProvider locale={locale} messages={messages}>
          <StatsSection />
        </NextIntlClientProvider>
      );
      const bandText = band.container.textContent ?? "";

      // Any digit here is a claim about how many people use the product or how much money it moves.
      expect(heroText).not.toMatch(/\d/);
      expect(bandText).not.toMatch(/\d/);
      expect(heroText).not.toMatch(/thousand|آلاف/i);
      expect(bandText).not.toMatch(/thousand|آلاف/i);
    });

    it(`states what the product does in ${locale}`, () => {
      const messages = messagesFor(locale);
      h.pathname = `/${locale}`;
      render(
        <NextIntlClientProvider locale={locale} messages={messages}>
          <StatsSection />
        </NextIntlClientProvider>
      );

      const items = messages.landing.stats.items;
      for (const key of ["splits", "balances", "settlements", "languages"] as const) {
        expect(screen.getByText(items[key].label)).toBeTruthy();
        expect(screen.getByText(items[key].detail)).toBeTruthy();
      }
    });
  }

  it("dropped the hero figure keys from both catalogs", () => {
    for (const locale of ["en", "ar"]) {
      const hero = messagesFor(locale).landing.heroSection;
      for (const gone of [
        "statUsers",
        "statTracked",
        "statCountries",
        "statUsersValue",
        "statTrackedValue",
        "statCountriesValue",
      ]) {
        expect(hero).not.toHaveProperty(gone);
      }
    }
  });

  it("leaves no placeholder social link in the footer", () => {
    const messages = messagesFor("en");
    const { container } = render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <FooterSection />
      </NextIntlClientProvider>
    );

    const hrefs = Array.from(container.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(hrefs).not.toContain("#");
    for (const name of ["Twitter", "Discord", "GitHub"]) {
      expect(container.textContent).not.toContain(name);
    }
  });
});
