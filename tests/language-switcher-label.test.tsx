// @vitest-environment jsdom
// #165: the switcher showed the *current* language and named the *action*, so on /en a
// voice-control user saying "English" got no match: the visible text was "English" but the
// accessible name was "Switch to العربية". WCAG 2.5.3 wants the name to contain the visible text,
// which the control now satisfies by showing the language it switches to.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import fs from "node:fs";
import path from "node:path";

const h = vi.hoisted(() => ({ pathname: "/en" }));

vi.mock("next/navigation", () => ({
  usePathname: () => h.pathname,
}));

import { LanguageSwitcher } from "@/components/LanguageSwitcher";

const messagesFor = (locale: string) =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), `messages/${locale}.json`), "utf8"));

afterEach(cleanup);

describe("#165 the language switcher's name contains the text on screen", () => {
  const cases = [
    { locale: "en", shows: "العربية", href: "/ar" },
    { locale: "ar", shows: "English", href: "/en" },
  ] as const;

  for (const { locale, shows, href } of cases) {
    it(`shows the target language and names it in ${locale}`, () => {
      h.pathname = `/${locale}`;
      render(
        <NextIntlClientProvider locale={locale} messages={messagesFor(locale)}>
          <LanguageSwitcher />
        </NextIntlClientProvider>
      );

      const link = screen.getByRole("link");
      const visible = (link.textContent ?? "").trim();
      const name = link.getAttribute("aria-label") ?? "";

      // The visible text is the language this control switches to, not the current one.
      expect(visible).toBe(shows);

      // Label in name: what a voice-control user reads on screen is inside the accessible name.
      expect(name).toContain(visible);
      expect(name.length).toBeGreaterThan(visible.length);

      expect(link.getAttribute("href")).toBe(href);
    });
  }
});
