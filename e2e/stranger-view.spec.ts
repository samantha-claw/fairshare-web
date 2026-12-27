import { test, expect, type Page } from "@playwright/test";

// #193, the rendered half. The seed has one account, so this proves the route and the shared not-found
// view at a narrow width in both locales - the path a reader actually reaches when a name does not
// resolve. The add-a-real-friend case needs a second seeded account, which is a fixture decision rather
// than something this spec can conjure.

const EMAIL = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
const PASSWORD = process.env.SEED_PASSWORD ?? "";
const UNKNOWN = "no-such-user-9f3c1a";

async function signIn(page: Page, locale: "en" | "ar" = "en") {
  await page.goto(`/${locale}/login`);
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => !window.location.pathname.endsWith("/login"), undefined, { timeout: 45_000 });
}

test.describe("#193 the stranger view", () => {
  for (const locale of ["en", "ar"] as const) {
    test(`renders one not-found view for an unknown name at 390 (${locale})`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await signIn(page, locale);
      await page.goto(`/${locale}/dashboard/u/${UNKNOWN}`);
      // The view resolves through one RPC; wait for the state rather than for a fixed time.
      await page.waitForFunction(
        () => !document.body.innerText.includes("…") && document.body.innerText.trim().length > 20,
        undefined,
        { timeout: 45_000 }
      );
      await page.waitForTimeout(600);

      const reading = await page.evaluate(() => {
        const text = document.body.innerText;
        return {
          hasNotFound: /unavailable|غير متاح/i.test(text),
          mentionsPrivate: /private|خاص/i.test(text),
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          robots: document.querySelector('meta[name="robots"]')?.getAttribute("content") ?? null,
        };
      });
      expect(reading.hasNotFound, "the not-found view did not render").toBe(true);
      expect(reading.mentionsPrivate, "the view says something about visibility").toBe(false);
      expect(reading.scrollWidth, `the page overflows at 390: ${reading.scrollWidth} against ${reading.clientWidth}`).toBeLessThanOrEqual(reading.clientWidth + 1);
      console.log("stranger view", locale, JSON.stringify(reading));
    });
  }
});
