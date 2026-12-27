import { test, type Page } from "@playwright/test";

// #664 sign-off captures: the money surfaces at a narrow width, in both locales, on the frozen approved
// head `e3d4012a`. The profile redesign shows no money at all, so the profile frames cannot answer
// whether the `--font-mono` rule reaches the figures a user reads - these are those frames.
//
// A camera, not a guard. This branch never merges: the spec and the `if: always()` upload are all of it.

const EMAIL = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
const PASSWORD = process.env.SEED_PASSWORD ?? "";
const GROUP_HREF = /\/dashboard\/groups\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:[/?#]|$)/;

async function signIn(page: Page, locale: "en" | "ar" = "en") {
  await page.goto(`/${locale}/login`);
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => !window.location.pathname.endsWith("/login"), undefined, { timeout: 45_000 });
}

test.describe("#664 money captures", () => {
  for (const locale of ["en", "ar"] as const) {
    test(`the money surfaces at 390 as the seeded app renders them (${locale})`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await signIn(page, locale);
      await page.goto(`/${locale}/dashboard`);
      await page.waitForFunction(
        () => [...document.querySelectorAll('a[href*="/dashboard/groups/"]')].some((a) => /[0-9a-f-]{36}/.test(a.getAttribute("href") ?? "")),
        undefined,
        { timeout: 45_000 }
      );
      await page.evaluate((source) => {
        const re = new RegExp(source);
        const anchor = [...document.querySelectorAll<HTMLAnchorElement>('a[href*="/dashboard/groups/"]')].find((a) =>
          re.test(a.getAttribute("href") ?? "")
        );
        anchor?.click();
      }, GROUP_HREF.source);
      await page.waitForFunction(() => /\/dashboard\/groups\/[0-9a-f-]{36}/.test(window.location.pathname), undefined, {
        timeout: 45_000,
      });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await page.waitForTimeout(400);
      await page.screenshot({ path: `test-results/captures/money-${locale}-group.png`, fullPage: true });

      // The expense modal: its amount input is `font-mono text-lg` and it is the element the #664 rule
      // exists for. An amount is typed so the face paints digits rather than a placeholder.
      const menuToggle = page.getByRole("button", { name: /toggle action menu|تبديل قائمة الإجراءات/i }).first();
      await menuToggle.waitFor({ timeout: 45_000 });
      await menuToggle.click();
      const addExpense = page.getByRole("button", { name: /add expense|إضافة مصروف/i }).first();
      await addExpense.waitFor({ timeout: 45_000 });
      await addExpense.click();
      const input = page.locator("#expense-amount");
      await input.waitFor({ state: "visible", timeout: 45_000 });
      await input.fill("1234.50");
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await page.waitForTimeout(400);
      await page.screenshot({ path: `test-results/captures/money-${locale}-amount.png`, fullPage: false });
    });
  }
});
