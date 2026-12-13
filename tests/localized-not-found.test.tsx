// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";

// #23: a missing page under /ar showed Next's English 404 with no way back. The boundary now takes
// its copy from the catalogs and links home through next-intl's Link. This pins the copy and the
// href it asks for; that the response is a real 404 and that the locale comes from the URL are
// checked against a running server, which a unit test cannot do.

const h = vi.hoisted(() => ({ locale: "en" }));

vi.mock("next-intl/server", () => ({
  getLocale: async () => h.locale,
  getTranslations: async (namespace: string) => {
    const messages = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), `messages/${h.locale}.json`), "utf8")
    );
    return (key: string) => messages[namespace][key];
  },
}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href, ...rest }: { children: React.ReactNode; href: string; className?: string }) => (
    <a href={href} data-testid="home-link" {...rest}>
      {children}
    </a>
  ),
}));

import NotFound from "@/app/not-found";

const messagesFor = (locale: string) =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), `messages/${locale}.json`), "utf8"));

afterEach(cleanup);

describe("#23 localized not-found page", () => {
  for (const locale of ["en", "ar"] as const) {
    it(`renders the ${locale} copy and a way home`, async () => {
      h.locale = locale;
      const messages = messagesFor(locale);

      render(await NotFound());

      expect(messages.notFound.title).toBeTruthy();
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(messages.notFound.title);
      expect(screen.getByText(messages.notFound.description)).toBeTruthy();

      const home = screen.getByTestId("home-link");
      expect(home.textContent).toBe(messages.notFound.backHome);
      expect(home.getAttribute("href")).toBe("/");
    });
  }

  it("does not fall back to English when the locale is Arabic", async () => {
    const en = messagesFor("en");
    const ar = messagesFor("ar");
    expect(ar.notFound.title).not.toBe(en.notFound.title);

    h.locale = "ar";
    render(await NotFound());
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(ar.notFound.title);
  });
});
