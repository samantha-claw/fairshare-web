import { test, expect, type Page } from "@playwright/test";

// #662: the activity page on a real session. The login form is driven the way a person drives it -
// email and password into the real inputs and the real submit - so this covers the auth path and the
// page, not a session injected around the app.
const EMAIL = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
const PASSWORD = process.env.SEED_PASSWORD ?? "";

async function signIn(page: Page, locale: "en" | "ar" = "en") {
  await page.goto(`/${locale}/login?next=/${locale}/dashboard/activity`);
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');
  // Wait on the pathname, not a glob: `?next=/en/dashboard/activity` ends with the same text, so a
  // glob would match a failed sign-in that never left the login page.
  await page.waitForFunction(
    (path) => window.location.pathname === path,
    `/${locale}/dashboard/activity`,
    { timeout: 45_000 }
  );
}

test("a real session renders the feed, with the collapsed settlement and a day boundary", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);

  const text = await page.evaluate(() => document.body.innerText);
  expect(text).toContain("Activity");
  // the collapsed settlement carries its step and its time, not a bare age
  expect(text).toMatch(/approved · \d+h ago/);
  // two day headers, so the boundary between today and yesterday is rendered
  expect(text).toContain("TODAY");
  expect(text).toContain("YESTERDAY");
  // the seeded expense name is there and the page did not fall back to the empty state
  expect(text).toContain("Reimbursementforantidisestablishmentarianism");
  expect(text).not.toContain("No activity yet");
});

test("a 45-character unbroken title does not push the page wide", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const overflow = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    win: window.innerWidth,
  }));
  expect(overflow.doc).toBeLessThanOrEqual(overflow.win);
});

test("Arabic is RTL and prints Western digits", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "ar");
  expect(await page.evaluate(() => document.documentElement.dir)).toBe("rtl");
  const text = await page.evaluate(() => document.body.innerText);
  expect(text).not.toMatch(/[\u0660-\u0669]/);
  expect(text).toContain("النشاط");
});
