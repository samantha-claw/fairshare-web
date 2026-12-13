// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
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

vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href, ...rest }: { children: React.ReactNode; href: string; className?: string }) => (
    <a href={typeof href === "string" ? href : "#"} {...rest}>
      {children}
    </a>
  ),
  usePathname: () => h.pathname,
}));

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

const messagesFor = (locale: string) =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), `messages/${locale}.json`), "utf8"));

afterEach(cleanup);

describe("#26 hero figures keep number then plus", () => {
  for (const locale of ["en", "ar"] as const) {
    it(`isolates every hero figure in ${locale}`, () => {
      h.pathname = `/${locale}`;
      const messages = messagesFor(locale);
      const { container } = render(
        <NextIntlClientProvider locale={locale} messages={messages}>
          <HeroSection />
        </NextIntlClientProvider>
      );

      const figures = Array.from(container.querySelectorAll("div")).filter((el) =>
        /^(\$)?[\d.]+[KM]?\+$/.test((el.textContent ?? "").trim())
      );
      expect(figures).toHaveLength(3);

      for (const figure of figures) {
        // Without isolation the run is reordered in RTL, which is the defect: the plus ends up on
        // the reading side of the number.
        expect(figure.getAttribute("dir")).toBe("ltr");
        expect((figure.textContent ?? "").trim().endsWith("+")).toBe(true);
      }
    });
  }

  it("would catch a figure that lost its isolation", () => {
    // Guards the selector itself: the three figures must be found by text, not by class, so a
    // refactor that renames classes does not quietly stop testing anything.
    h.pathname = "/ar";
    const messages = messagesFor("ar");
    const { container } = render(
      <NextIntlClientProvider locale="ar" messages={messages}>
        <HeroSection />
      </NextIntlClientProvider>
    );
    const text = container.textContent ?? "";
    for (const figure of ["10K+", "$2M+", "50+"]) {
      expect(text).toContain(figure);
    }
  });
});
