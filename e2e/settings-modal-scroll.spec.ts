import { test, expect, type Page } from "@playwright/test";

// #477: the settings modal did not scroll. At 720 the panel was capped at 648 with 1567 of content and
// nothing scrollable inside it, so the Danger Zone - and the archive control in it - could not be
// reached at all. The structural case in `tests/settings-modal-scroll.test.tsx` pins the shape; this
// one proves the reachability, in a real layout, at a phone viewport.
const EMAIL = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
const PASSWORD = process.env.SEED_PASSWORD ?? "";

const COPY = {
  en: { settings: "Group Settings", archive: "Archive group" },
  ar: { settings: "إعدادات المجموعة", archive: "أرشفة المجموعة" },
} as const;

async function signIn(page: Page, locale: "en" | "ar") {
  await page.goto(`/${locale}/login`);
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');
  try {
    await page.waitForFunction(() => !window.location.pathname.endsWith("/login"), undefined, { timeout: 45_000 });
  } catch {
    const text = await page.evaluate(() => document.body.innerText);
    throw new Error(`sign-in did not leave the login page. The page said: ${text}`);
  }
}

for (const locale of ["en", "ar"] as const) {
  test(`the settings modal scrolls to the Danger Zone at 390 (${locale})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, locale);

    // A group from the seed, opened the way a reader opens one.
    await page.goto(`/${locale}/dashboard/groups`);
    await page
      .locator('a[href*="/dashboard/groups/"]:not([href*="/archived"]):not([href*="/new"])')
      .first()
      .click();
    await page.waitForFunction(() => /\/dashboard\/groups\/[0-9a-f-]{36}/.test(window.location.pathname), undefined, {
      timeout: 45_000,
    });

    await page.getByRole("button", { name: COPY[locale].settings }).first().click();
    const dialog = page.locator('[role="dialog"][aria-modal="true"]');
    await expect(dialog).toBeVisible();

    // The property, not a pixel count: a scroller is only a scroller if its content is taller than it.
    const scroller = dialog.locator('[class*="overflow-y-auto"]');
    await expect(scroller, "the modal has no scrolling body").toHaveCount(1);
    const overflows = await scroller.evaluate((el) => el.scrollHeight > el.clientHeight + 1);
    expect(overflows, "the body does not overflow, so this viewport cannot show the defect").toBe(true);

    const title = dialog.locator("h3").first();
    await expect(title).toBeInViewport();

    // Scroll the body to its end, the way a reader reaching for the Danger Zone does.
    await scroller.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await page.waitForFunction(
      () => {
        const el = document.querySelector('[role="dialog"] [class*="overflow-y-auto"]') as HTMLElement | null;
        return el ? Math.abs(el.scrollTop + el.clientHeight - el.scrollHeight) <= 2 : false;
      },
      undefined,
      { timeout: 10_000 }
    );

    // The archive control is now reachable: in view and pressable, which is what the defect denied.
    const archive = dialog.getByRole("button", { name: COPY[locale].archive });
    await expect(archive).toBeInViewport();
    await expect(archive).toBeEnabled();

    // And the header stayed put. Asserted AFTER the scroll on purpose: this is the property the
    // `expense-modal` shape gives and the `settle-modal` shape does not, and a refactor that moved the
    // header inside the scroller would leave the earlier assertion passing and this one failing.
    await expect(title, "the header scrolled away with the body").toBeInViewport();
  });
}
