import { test, expect } from "@playwright/test";
import {
  MONEY_AMOUNT_ATTRIBUTE,
  MONEY_HIDDEN_ATTRIBUTE,
  MONEY_VISIBILITY_STORAGE_KEY,
} from "../lib/money-visibility";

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

// The other half of the mechanism, and the half that fails open: the stylesheet rule. A rename that
// reached the script and the hook but missed the rule would leave a selector matching nothing - every
// amount on screen, the control still looking like it works, and no attribute test failing, because the
// attribute is set correctly. So this reads the computed style rather than the attribute, the sheet or
// the string in it: what matters is that an element carrying the amount attribute is not painted.
test.describe("#282 the stylesheet rule hides what the attribute says to hide", () => {
  test("an element carrying the amount attribute is hidden while the attribute is set, and shown without it", async ({
    page,
  }) => {
    await page.goto("/en/login");
    await page.evaluate((attribute) => {
      const probe = document.createElement("span");
      probe.id = "money-probe";
      probe.textContent = "1,234.56";
      probe.setAttribute(attribute, "");
      document.body.appendChild(probe);
    }, MONEY_AMOUNT_ATTRIBUTE);

    const visibility = () =>
      page.evaluate(() => {
        const probe = document.getElementById("money-probe");
        return probe === null ? "missing" : getComputedStyle(probe).visibility;
      });

    expect(await visibility(), "an amount was already hidden with no attribute on <html>").toBe("visible");

    await page.evaluate((attribute) => document.documentElement.setAttribute(attribute, ""), MONEY_HIDDEN_ATTRIBUTE);
    expect(
      await visibility(),
      "the hiding rule did not match: the attribute is set on <html> and an amount is still painted, which is the rule matching nothing"
    ).toBe("hidden");

    await page.evaluate((attribute) => document.documentElement.removeAttribute(attribute), MONEY_HIDDEN_ATTRIBUTE);
    expect(await visibility(), "the amount stayed hidden after the attribute was removed").toBe("visible");
  });

  // The tab is the surface with three of the five controls, and it hides the same way the widget does:
  // hidden renders masked dots and no amount element at all. So this loads a group's overview with the
  // preference visible, the only state in which the element exists, and then sets the attribute.
  test("the group overview's own amounts stop being painted when the attribute is set", async ({ page }) => {
    const email = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
    const password = process.env.SEED_PASSWORD ?? "";
    await page.goto("/en/login");
    await page.fill("#email", email);
    await page.fill("#password", password);
    await page.click('button[type="submit"]');
    await page.waitForFunction(() => !window.location.pathname.endsWith("/login"), undefined, { timeout: 45_000 });
    await page.goto("/en/dashboard");
    const groupLink = page.locator('a[href*="/dashboard/groups/"]').first();
    await groupLink.waitFor({ timeout: 45_000 });
    const href = await groupLink.getAttribute("href");
    await page.goto(href ?? "/en/dashboard");
    await page.waitForSelector(`[${MONEY_AMOUNT_ATTRIBUTE}]`, { timeout: 45_000 });

    const painted = () =>
      page.evaluate((attribute) => {
        const amounts = [...document.querySelectorAll(`[${attribute}]`)];
        return {
          count: amounts.length,
          paintedCount: amounts.filter((element) => getComputedStyle(element).visibility !== "hidden").length,
        };
      }, MONEY_AMOUNT_ATTRIBUTE);

    const before = await painted();
    expect(
      before.count,
      "no amount element on the group overview: either the seed's group has no balance to render, or the tab stopped carrying the attribute"
    ).toBeGreaterThan(0);
    expect(before.paintedCount, "an amount was hidden before the attribute was set").toBe(before.count);

    await page.evaluate((attribute) => document.documentElement.setAttribute(attribute, ""), MONEY_HIDDEN_ATTRIBUTE);
    const after = await painted();
    expect(
      after.paintedCount,
      `${after.paintedCount} of ${after.count} amounts on the group overview were still painted: the rule and the tab disagree about the attribute`
    ).toBe(0);
  });

  // And on the app's own amounts, with a real session. The preference is left visible on purpose:
  // once it is hidden and React has hydrated, the widget renders masked dots instead of an amount
  // element, so a page loaded already hidden has nothing with the attribute to measure - the rule's
  // job is the frame before that, and the hydrated state is the control's job. What this proves is the
  // half a rename breaks: that the rule selects the elements the components actually render.
  test("the dashboard's own amounts stop being painted when the attribute is set", async ({ page }) => {
    const email = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
    const password = process.env.SEED_PASSWORD ?? "";
    await page.goto("/en/login");
    await page.fill("#email", email);
    await page.fill("#password", password);
    await page.click('button[type="submit"]');
    await page.waitForFunction(() => !window.location.pathname.endsWith("/login"), undefined, { timeout: 45_000 });
    await page.goto("/en/dashboard");
    await page.waitForSelector(`[${MONEY_AMOUNT_ATTRIBUTE}]`, { timeout: 45_000 });

    const painted = () =>
      page.evaluate((attribute) => {
        const amounts = [...document.querySelectorAll(`[${attribute}]`)];
        return {
          count: amounts.length,
          paintedCount: amounts.filter((element) => getComputedStyle(element).visibility !== "hidden").length,
        };
      }, MONEY_AMOUNT_ATTRIBUTE);

    const before = await painted();
    expect(before.count, "the dashboard rendered no amount at all, so this case proves nothing").toBeGreaterThan(0);
    expect(before.paintedCount, "an amount was hidden before the attribute was set").toBe(before.count);

    await page.evaluate((attribute) => document.documentElement.setAttribute(attribute, ""), MONEY_HIDDEN_ATTRIBUTE);
    const after = await painted();
    expect(
      after.paintedCount,
      `${after.paintedCount} of ${after.count} amounts were still painted: the rule and the components disagree about the attribute`
    ).toBe(0);
  });
});
