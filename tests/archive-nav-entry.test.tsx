// @vitest-environment jsdom
// #477: the archive page shipped with a route and no way to reach it, so the feature existed only for
// a reader who typed the URL. The groups list now links there, but a reader on any other screen still
// had no route, so the archive is a destination of its own in the sidebar.
//
// Two things are easy to get wrong here and both are pinned below: the label has to exist in both
// catalogues (next-intl renders the key path rather than throwing, so a missing one ships as
// `sidebar.archived` on screen), and the archive path lives under `/dashboard/groups`, so a plain
// `startsWith` marks Groups as current at the same time - two entries lit is worse than none.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

import { Sidebar } from "@/components/layout/sidebar";

const state = vi.hoisted(() => ({ pathname: "/dashboard" }));

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string) => key,
}));

vi.mock("next/navigation", () => ({ usePathname: () => state.pathname }));

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  usePathname: () => state.pathname,
}));

vi.mock("@/providers/theme-provider", () => ({
  useTheme: () => ({ isDark: false, toggle: () => {} }),
}));

const ARCHIVE = "/dashboard/groups/archived";

/** The sidebar's nav links, rendered as if the reader were on `pathname`. */
function navLinks(pathname: string): Array<{ href: string; current: boolean }> {
  state.pathname = pathname;
  const { container, unmount } = render(
    <Sidebar displayName="Mu" avatarUrl="" onSignOut={() => {}} />
  );
  const links = Array.from(container.querySelectorAll("nav a")).map((link) => ({
    href: link.getAttribute("href") ?? "",
    current: link.getAttribute("aria-current") === "page",
  }));
  unmount();
  return links;
}

describe("#477 the archive is a destination in the sidebar", () => {
  it("links to the archive page from the nav", () => {
    const link = navLinks("/dashboard").find((item) => item.href === ARCHIVE);
    expect(link, `no nav entry points at ${ARCHIVE}`).toBeDefined();
  });

  it("marks the archive as the current destination, and does not also mark Groups", () => {
    const links = navLinks(ARCHIVE);
    const current = links.filter((item) => item.current).map((item) => item.href);
    expect(current, `the archive page lights up: ${current.join(", ") || "nothing"}`).toEqual([ARCHIVE]);
  });

  it("still marks Groups as current on the groups list itself", () => {
    const links = navLinks("/dashboard/groups");
    const current = links.filter((item) => item.current).map((item) => item.href);
    expect(current, `the groups list lights up: ${current.join(", ") || "nothing"}`).toEqual([
      "/dashboard/groups",
    ]);
  });

  it("has the label in both catalogues, because next-intl prints a missing key rather than failing", () => {
    const root = join(__dirname, "..");
    for (const locale of ["en", "ar"]) {
      const messages = JSON.parse(readFileSync(join(root, "messages", `${locale}.json`), "utf8"));
      const label = messages?.sidebar?.archived;
      expect(typeof label, `${locale}.json has no sidebar.archived`).toBe("string");
      expect(String(label).trim(), `${locale}.json's sidebar.archived is empty`).not.toBe("");
    }
  });
});
