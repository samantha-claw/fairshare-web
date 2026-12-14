// @vitest-environment jsdom
// #211: at phone width, closing the landing menu with focus on a link inside it left focus on the
// body, because a pointer click in Safari does not move focus to the toggle. The next Tab then
// restarted at the top of the page. The toggle now takes focus back, but only when it would
// otherwise be lost: it must not steal focus from elsewhere, and it must not change #201's
// distinct behaviour at the desktop breakpoint, which hands focus to the always-visible logo.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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

const messages = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "messages/en.json"), "utf8")
) as { landing: { nav: { home: string; openMenu: string; closeMenu: string } } };

afterEach(cleanup);

function renderHero() {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <HeroSection />
    </NextIntlClientProvider>
  );
  return { menu: document.getElementById("mobile-menu")! };
}

describe("#211 an ordinary menu close keeps focus on the toggle", () => {
  it("moves focus to the toggle when it would otherwise be lost inside the menu", () => {
    const { menu } = renderHero();
    // Open the menu, then put focus on a link inside it.
    fireEvent.click(screen.getByRole("button", { name: messages.landing.nav.openMenu }));
    const insideLink = menu.querySelector("a") as HTMLAnchorElement;
    expect(insideLink).toBeTruthy();
    insideLink.focus();
    expect(document.activeElement).toBe(insideLink);

    // A pointer click in Safari does not move focus first, so the toggle is clicked while focus is
    // still on the link. jsdom's fireEvent.click has the same property, which is the point.
    const closeButton = screen.getByRole("button", { name: messages.landing.nav.closeMenu });
    fireEvent.click(closeButton);

    expect(document.activeElement).toBe(closeButton);
  });

  it("does not steal focus when it is already somewhere else", () => {
    renderHero();

    fireEvent.click(screen.getByRole("button", { name: messages.landing.nav.openMenu }));
    const outside = screen.getByRole("link", { name: messages.landing.nav.home });
    outside.focus();
    expect(document.activeElement).toBe(outside);

    const closeButton = screen.getByRole("button", { name: messages.landing.nav.closeMenu });
    fireEvent.click(closeButton);

    expect(document.activeElement).toBe(outside);
    // and the menu did close: the toggle is back to offering to open it
    expect(closeButton.getAttribute("aria-expanded")).toBe("false");
  });
});
