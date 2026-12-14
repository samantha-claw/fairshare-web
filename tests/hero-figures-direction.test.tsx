// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import fs from "node:fs";
import path from "node:path";

// #26: on /ar the hero figures read "+10K" instead of "10K+". The figure is one text run whose
// trailing plus is a neutral character, so in an RTL paragraph the bidi algorithm moves it to the
// other side of the number. Each figure is now isolated with dir="ltr", which pins the order.

const h = vi.hoisted(() => ({ pathname: "/ar" }));

vi.mock("next/navigation", () => ({
  usePathname: () => h.pathname,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

vi.mock("@/i18n/navigation", async () => {
  const { forwardRef } = await import("react");
  return {
    Link: forwardRef<HTMLAnchorElement, React.ComponentPropsWithoutRef<"a">>((props, ref) =>
      <a {...props} ref={ref} />
    ),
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

const messagesFor = (locale: string) =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), `messages/${locale}.json`), "utf8"));

afterEach(cleanup);

describe("#26 hero figures keep number then plus", () => {
  for (const locale of ["en", "ar"] as const) {
    it(`isolates every hero figure in ${locale}`, () => {
      h.pathname = `/${locale}`;
      const messages = messagesFor(locale);
      render(
        <NextIntlClientProvider locale={locale} messages={messages}>
          <HeroSection />
        </NextIntlClientProvider>
      );

      // #184: the three figures are catalog entries, so the expected text comes from the catalog
      // rather than from a digit-shaped regex, which would only ever match the English ones.
      const hero = messages.landing.heroSection;
      const figures = [hero.statUsersValue, hero.statTrackedValue, hero.statCountriesValue].map(
        (value) => screen.getByText(value)
      );
      expect(figures).toHaveLength(3);

      for (const figure of figures) {
        // Without isolation the run is reordered in RTL, which is the defect: the plus ends up on
        // the reading side of the number.
        expect(figure.getAttribute("dir")).toBe("ltr");
        expect((figure.textContent ?? "").trim().endsWith("+")).toBe(true);
      }

      if (locale === "ar") {
        // #184: K and M are English abbreviations and must not survive into the Arabic hero.
        for (const value of [hero.statUsersValue, hero.statTrackedValue, hero.statCountriesValue]) {
          expect(value).not.toMatch(/[KM]/);
        }
        expect(hero.statTrackedValue).not.toContain("$");
      }
    });
  }

  it("keeps each impact counter number before its suffix inside an LTR group", () => {
    const messages = messagesFor("ar");
    const { getByText } = render(
      <NextIntlClientProvider locale="ar" messages={messages}>
        <StatsSection />
      </NextIntlClientProvider>
    );
    const stats = messages.landing.stats;
    const expectations = [
      [stats.activeUsers, "+"], [stats.expensesTracked, "+"],
      [stats.countries, "+"], [stats.usdTracked, "M+"],
    ];
    for (const [label, suffix] of expectations) {
      const group = getByText(label).previousElementSibling!;
      expect(group.getAttribute("dir")).toBe("ltr");
      expect(Array.from(group.children, (child) => child.textContent)).toEqual(["0", suffix]);
    }
  });
});
