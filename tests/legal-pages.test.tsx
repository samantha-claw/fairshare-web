// @vitest-environment jsdom
// #21 — the footer's Privacy and Terms links went to routes that did not exist, so both pages
// answered 404 in both locales. These pin what the pages now render: the approved copy's structure
// in each locale, the last-updated line the user asked for, and no leftover draft heading.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

import { LegalDocumentView } from "@/components/legal/legal-document";
import { LAST_UPDATED, legalContent, type LegalLocale } from "@/lib/legal-content";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

afterEach(cleanup);

const documents = [
  ["privacy", legalContent.privacy],
  ["terms", legalContent.terms],
] as const;

describe("#21 the legal pages", () => {
  it.each(documents.flatMap(([name, byLocale]) =>
    (["en", "ar"] as LegalLocale[]).map((locale) => [name, locale, byLocale[locale]] as const)
  ))("renders %s in %s with the approved structure", (name, locale, document) => {
    const { container } = render(<LegalDocumentView document={document} locale={locale} />);
    const text = container.textContent ?? "";

    expect(container.querySelector("h1")?.textContent).toBe(document.title);
    expect(text).toContain(LAST_UPDATED[locale]);
    for (const section of document.sections) {
      if (section.heading) expect(text).toContain(section.heading);
      // The copy marks a few phrases with `**`, which the view renders as emphasis, so compare the
      // words without the markers.
      for (const item of section.items) expect(text).toContain(item.replaceAll("**", ""));
    }
    expect(container.querySelectorAll("li")).toHaveLength(
      document.sections.reduce((total, section) => total + section.items.length, 0)
    );
    expect(text).not.toMatch(/DRAFT/i);
    // No stray markdown survives into the page.
    expect(text).not.toContain("**");
    expect(name === "privacy" ? document.sections.length : document.sections.length).toBeGreaterThan(0);
  });

  it("gives each route its own title and description, from the approved document name", () => {
    for (const [name, title] of [["privacy", "Privacy Policy"], ["terms", "Terms of Use"]] as const) {
      const page = read(`app/[locale]/${name}/page.tsx`);
      expect(page).toContain("export function generateMetadata");
      expect(page).toContain("document.title");
      expect(page).toContain("document.intro[0]");
      // The approved page name is the source, not a second literal.
      expect(page).not.toContain(`"${title}"`);
    }
  });

  it("carries the exact last-updated lines the user specified", () => {
    expect(LAST_UPDATED.en).toBe("Last updated: December 2026");
    expect(LAST_UPDATED.ar).toBe("آخر تحديث: ديسمبر 2026");
  });

  it("keeps both locales the same shape, so neither is a partial document", () => {
    for (const [, byLocale] of documents) {
      const en = byLocale.en;
      const ar = byLocale.ar;
      expect(ar.sections.map((section) => section.items.length)).toEqual(
        en.sections.map((section) => section.items.length)
      );
      expect(ar.sections.map((section) => section.heading.length > 0)).toEqual(
        en.sections.map((section) => section.heading.length > 0)
      );
    }
  });

  it("routes both links at the pages, and makes the register sentence clickable", () => {
    const footer = read("components/landing/footer-section.tsx");
    expect(footer).toContain('href: "/privacy"');
    expect(footer).toContain('href: "/terms"');
    expect(read("app/[locale]/privacy/page.tsx")).toContain('legalContent.privacy[locale === "ar" ? "ar" : "en"]');
    expect(read("app/[locale]/terms/page.tsx")).toContain('legalContent.terms[locale === "ar" ? "ar" : "en"]');
    const register = read("app/[locale]/(auth)/register/page.tsx");
    expect(register).toMatch(/<Link href="\/terms"[\s\S]{0,200}auth\.register\.footer/);
  });
});
