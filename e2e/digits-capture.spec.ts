import { test, type Page } from "@playwright/test";

// #181 sign-off frames: one Arabic page at 390, before and after the digit change, same seed and same
// spec bytes. A camera, not a guard. The branch never merges.

const EMAIL = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
const PASSWORD = process.env.SEED_PASSWORD ?? "";

async function signIn(page: Page, locale: "en" | "ar" = "ar") {
  await page.goto(`/${locale}/login`);
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => !window.location.pathname.endsWith("/login"), undefined, { timeout: 45_000 });
}

test.describe("#181 digit capture", () => {
  test("the group activity tab at 390, Arabic", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, "ar");
    await page.goto("/ar/dashboard");
    await page.waitForFunction(
      () => [...document.querySelectorAll('a[href*="/dashboard/groups/"]')].some((a) => /[0-9a-f-]{36}/.test(a.getAttribute("href") ?? "")),
      undefined,
      { timeout: 45_000 }
    );
    await page.evaluate(() => {
      const re = /\/dashboard\/groups\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:[/?#]|$)/;
      const anchor = [...document.querySelectorAll<HTMLAnchorElement>('a[href*="/dashboard/groups/"]')].find((a) =>
        re.test(a.getAttribute("href") ?? "")
      );
      anchor?.click();
    });
    await page.waitForFunction(() => /\/dashboard\/groups\/[0-9a-f-]{36}/.test(window.location.pathname), undefined, {
      timeout: 45_000,
    });
    // The activity tab, so the frame carries dates and amounts together.
    const tab = page.getByRole("tab", { name: /النشاط|activity/i }).first();
    await tab.waitFor({ timeout: 45_000 });
    await tab.click();
    await page.waitForTimeout(2000);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.screenshot({ path: "test-results/captures/digits-ar-390.png", fullPage: true });
  });
});
