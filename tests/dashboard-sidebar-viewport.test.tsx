// @vitest-environment jsdom
// The desktop sidebar used to take its height from the page. Nothing pinned it to the viewport, so
// on a long page the flex row grew to the document and the sidebar grew with it: the nav stayed at
// the top of the page and the profile, language, theme and sign-out controls ended up wherever the
// page happened to end. The fix is two halves that only work together - a viewport-height, sticky
// column in the shell, and an internal scroll area on the sidebar so its own content cannot push it
// past that height.
//
// These pin both halves (removing either one fails here) and pin the mobile overlay to neither: it
// renders the same component inside a `fixed inset-y-0` wrapper that already sizes it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

import { Sidebar } from "@/components/layout/sidebar";

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string) => key,
}));

vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard" }));

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  usePathname: () => "/dashboard",
}));

vi.mock("@/providers/theme-provider", () => ({
  useTheme: () => ({ isDark: false, toggle: () => {} }),
}));

const root = join(__dirname, "..");
const shell = readFileSync(join(root, "components/layout/dashboard-shell.tsx"), "utf8");

/** A viewport-height utility: `h-screen`, `h-dvh`, or the arbitrary equivalents, optionally `md:`. */
const VIEWPORT_HEIGHT = /(^|\s)(md:)?(h-screen|h-dvh|h-svh|h-\[100dvh\]|h-\[100svh\]|h-\[100vh\])(\s|$)/;

function asideClass(isMobile: boolean): string {
  const { container, unmount } = render(
    <Sidebar displayName="Mu" avatarUrl="" onSignOut={() => {}} isMobile={isMobile} />
  );
  const aside = container.querySelector("aside");
  const className = aside?.getAttribute("class") ?? "";
  unmount();
  return className;
}

describe("the dashboard sidebar ends with the screen instead of the page", () => {
  it("gives the desktop sidebar wrapper a viewport height and pins it to the top", () => {
    // Anchored on the shell's own section marker so the assertions cannot drift onto the mobile
    // overlay or the main column.
    const marker = shell.indexOf("Desktop Sidebar");
    expect(marker, "the desktop sidebar wrapper is gone from dashboard-shell.tsx").toBeGreaterThan(-1);

    const wrapper = shell.slice(marker).match(/<div className="([^"]*)"/)?.[1] ?? "";
    expect(wrapper, "could not find the desktop sidebar wrapper's classes").not.toBe("");

    expect(
      wrapper,
      `the desktop sidebar wrapper has no viewport height, so it stretches to the page: "${wrapper}"`
    ).toMatch(VIEWPORT_HEIGHT);
    expect(wrapper, `the desktop sidebar wrapper is not pinned: "${wrapper}"`).toMatch(/(^|\s)(md:)?sticky(\s|$)/);
    expect(wrapper, `a pinned sidebar needs a top offset: "${wrapper}"`).toMatch(/(^|\s)(md:)?top-0(\s|$)/);
  });

  it("lets the desktop sidebar scroll its own content instead of growing", () => {
    const className = asideClass(false);

    expect(className, `the desktop sidebar fills its wrapper: "${className}"`).toMatch(
      /(^|\s)(md:)?h-full(\s|$)/
    );
    expect(
      className,
      `the desktop sidebar has no scroll area of its own, so long content grows the column: "${className}"`
    ).toMatch(/(^|\s)(md:)?overflow-y-auto(\s|$)/);
  });

  it("leaves the mobile overlay to the fixed wrapper that already sizes it", () => {
    const className = asideClass(true);

    expect(className, "the mobile sidebar branch is not being rendered").toMatch(/h-full/);
    expect(
      className,
      `the mobile sidebar picked up the desktop scroll area: "${className}"`
    ).not.toMatch(/overflow-y-auto/);
    expect(className, `the mobile sidebar picked up the desktop pin: "${className}"`).not.toMatch(
      /sticky/
    );
  });
});
