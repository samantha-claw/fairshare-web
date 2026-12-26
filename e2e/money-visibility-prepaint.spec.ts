import { test, expect } from "@playwright/test";
import { MONEY_VISIBILITY_STORAGE_KEY } from "../lib/money-visibility";

// #282 finding 2: the money-visibility preference has to be applied **before first paint**, not when
// React hydrates. A reader who hid their balances before a screen share and then reloaded must not see
// them for a frame - that frame is the whole failure the control exists to prevent.
//
// The mechanism is an inline script in the root layout that sets `data-money-hidden` on <html>, and a
// stylesheet rule that hides `[data-money-amount]` while it is present. The attribute being set before
// `DOMContentLoaded` is the proof that the script ran before the body was painted.
//
// This is deliberately an outcome check rather than a count of scripts: `tests/security-headers-middleware.test.ts`
// asserts that every inline script in the layout carries a nonce, and a nonce in the markup proves
// nothing about whether the **policy** allows it. If the CSP dropped the nonce, the browser would block
// this script silently, the flash would come back for every stored-hidden reader, and a count would
// stay green. Here, a blocked script means no attribute, and the case fails.
//
// Signed-out on purpose: the root layout is the same on every route, so the login page carries the same
// script under the same policy, and this needs no seed.

test.describe("#282 the stored preference is applied before first paint", () => {
  test("a stored 'hidden' sets the attribute before the body is parsed", async ({ page }) => {
    // The key is handed to the page as an argument: this function is serialized and runs in the
    // browser, where a module constant from the test file does not exist.
    await page.addInitScript((key: string) => {
      try {
        window.localStorage.setItem(key, "hidden");
      } catch {
        /* storage unavailable: the case below would then be meaningless, and the assertion fails */
      }
      document.addEventListener("DOMContentLoaded", () => {
        (window as unknown as { __hiddenAtParsed?: boolean }).__hiddenAtParsed =
          document.documentElement.hasAttribute("data-money-hidden");
      });
    }, MONEY_VISIBILITY_STORAGE_KEY);

    await page.goto("/en/login");

    const hiddenAtParsed = await page.evaluate(
      () => (window as unknown as { __hiddenAtParsed?: boolean }).__hiddenAtParsed
    );
    expect(
      hiddenAtParsed,
      "the attribute was not set before the document was parsed: either the inline script did not run - a CSP that blocks it fails exactly here - or it ran after the body was painted, which is the flash"
    ).toBe(true);
    // And it is still there once everything has hydrated and settled.
    expect(await page.evaluate(() => document.documentElement.hasAttribute("data-money-hidden"))).toBe(true);
  });

  test("no stored preference leaves the attribute off, so a first-time reader sees their money", async ({ page }) => {
    await page.addInitScript((key: string) => {
      try {
        window.localStorage.removeItem(key);
      } catch {
        /* nothing stored */
      }
    }, MONEY_VISIBILITY_STORAGE_KEY);

    await page.goto("/en/login");

    expect(await page.evaluate(() => document.documentElement.hasAttribute("data-money-hidden"))).toBe(false);
  });
});
