// @vitest-environment jsdom
// #164 — an open landing mobile menu outlived the `lg` breakpoint: the compiled
// `group-data-[state=active]:block` rule outranked `lg:hidden`, so widening the viewport with the
// menu open left it on screen, and with a language switcher inside it, two switchers were visible.
// These pin that reaching the breakpoint closes it, and that the menu still opens below it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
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

// A controllable MediaQueryList, since jsdom ships no matchMedia.
const media = {
  matches: false,
  listeners: new Set<(e: { matches: boolean }) => void>(),
  set(matches: boolean) {
    this.matches = matches;
    for (const listener of this.listeners) listener({ matches });
  },
};

beforeEach(() => {
  media.matches = false;
  media.listeners.clear();
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: media.matches,
    media: query,
    addEventListener: (_: string, cb: (e: { matches: boolean }) => void) => media.listeners.add(cb),
    removeEventListener: (_: string, cb: (e: { matches: boolean }) => void) => media.listeners.delete(cb),
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
    onchange: null,
  })) as unknown as typeof window.matchMedia;
});

afterEach(cleanup);

import { HeroSection } from "@/components/landing/hero-section";

const messages = () =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), "messages/en.json"), "utf8"));

function renderHero() {
  return render(
    <NextIntlClientProvider locale="en" messages={messages()}>
      <HeroSection />
    </NextIntlClientProvider>
  );
}

const openButton = () => screen.getByRole("button", { name: /open menu/i });
// The state lives on the <nav>, which is what the group-data-* classes read.
const nav = (container: HTMLElement) => container.querySelector("nav");
const isOpen = (container: HTMLElement) => nav(container)?.getAttribute("data-state") === "active";

describe("#164 the landing menu and the lg breakpoint", () => {
  it("opens below the breakpoint", () => {
    const { container } = renderHero();

    expect(isOpen(container)).toBe(false);

    // Hold the element: once the menu is open its label becomes "Close Menu", so re-querying by the
    // open label would fail for the wrong reason.
    const button = openButton();
    fireEvent.click(button);

    expect(isOpen(container)).toBe(true);
    expect(button.getAttribute("aria-expanded")).toBe("true");
  });

  it("closes when the viewport reaches the breakpoint, the way a tablet rotation does", () => {
    const { container } = renderHero();

    fireEvent.click(openButton());
    expect(isOpen(container)).toBe(true);

    // The resize across 1024: the media query reports a match. Wrapped in act because the listener
    // sets state outside React's event system, which is exactly what a real resize does.
    act(() => media.set(true));

    expect(isOpen(container)).toBe(false);
    expect(openButton().getAttribute("aria-expanded")).toBe("false");
  });

  it("moves focus from a mobile menu link to the visible home link on a forced close", () => {
    const { container } = renderHero();
    fireEvent.click(openButton());
    const menuLink = container.querySelector<HTMLAnchorElement>("#mobile-menu a")!;
    menuLink.focus();
    expect(document.activeElement).toBe(menuLink);

    act(() => media.set(true));

    expect(document.activeElement).toBe(screen.getByRole("link", { name: "Home" }));
    expect(isOpen(container)).toBe(false);
  });

  it("does not move focus outside the menu on resize or on ordinary toggle close", () => {
    renderHero();
    const toggle = openButton();
    fireEvent.click(toggle);
    toggle.focus();
    fireEvent.click(toggle);
    expect(document.activeElement).toBe(toggle);

    fireEvent.click(toggle);
    const firstDesktopLink = screen.getAllByRole("link", { name: "Features" })[0];
    firstDesktopLink.focus();
    act(() => media.set(true));
    expect(document.activeElement).toBe(firstDesktopLink);
  });

  it("stays closed on a wide viewport, and does not reopen on a narrow one", () => {
    media.matches = true;
    const { container } = renderHero();

    expect(isOpen(container)).toBe(false);

    act(() => media.set(false));
    expect(isOpen(container)).toBe(false);
  });
});
