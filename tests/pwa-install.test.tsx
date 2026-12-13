// @vitest-environment jsdom
// #139 — the install event can arrive before React hydrates. These exercise the real button: the
// head script's slot is the only source of the prompt, so the cases here are "the slot was already
// filled when the component mounted", "it was filled afterwards", and "it is empty".
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { clearInstallPrompt, PwaInstallButton } from "../components/pwa/pwa-install";

const h = vi.hoisted(() => ({ standalone: false }));
const messages = { pwa: { install: "Install FairShare" } };
const slot = () => (window as Window & { __fairshareInstallPrompt?: unknown }).__fairshareInstallPrompt;

function stash(prompt: unknown) {
  (window as Window & { __fairshareInstallPrompt?: unknown }).__fairshareInstallPrompt = prompt;
}

function renderButton() {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PwaInstallButton />
    </NextIntlClientProvider>
  );
}

const installButton = () => screen.queryByRole("button", { name: /install fairshare/i });

beforeEach(() => {
  h.standalone = false;
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: h.standalone && query.includes("display-mode: standalone"),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});

afterEach(() => {
  cleanup();
  clearInstallPrompt();
  vi.unstubAllGlobals();
});

describe("#139 the install action survives an event that arrived before hydration", () => {
  it("shows the action when the head script already stashed the event", () => {
    stash({ prompt: vi.fn(async () => "accepted") });
    renderButton();
    expect(installButton()).not.toBeNull();
  });

  it("shows nothing before the browser allows installing", () => {
    renderButton();
    expect(installButton()).toBeNull();
  });

  it("appears when the event lands after the component mounted", () => {
    renderButton();
    expect(installButton()).toBeNull();
    act(() => {
      stash({ prompt: vi.fn(async () => "accepted") });
      window.dispatchEvent(new Event("fairshare:installprompt"));
    });
    expect(installButton()).not.toBeNull();
  });

  it("prompts once, clears the slot and disappears", () => {
    const prompt = { prompt: vi.fn(async () => "accepted") };
    stash(prompt);
    renderButton();
    act(() => installButton()?.click());
    expect(prompt.prompt).toHaveBeenCalledTimes(1);
    expect(slot()).toBeNull();
    expect(installButton()).toBeNull();
  });

  it("offers nothing inside an installed window", () => {
    h.standalone = true;
    stash({ prompt: vi.fn(async () => "accepted") });
    renderButton();
    expect(installButton()).toBeNull();
  });

  it("keeps the catching script in the document head", () => {
    const layout = readFileSync(resolve(process.cwd(), "app/layout.tsx"), "utf8");
    const head = layout.slice(layout.indexOf("<head>"), layout.indexOf("</head>"));
    expect(head).toContain("__fairshareInstallPrompt");
    expect(head).toContain("fairshare:installprompt");
  });
});
