import { test, expect, type Page } from "@playwright/test";

// #662: the activity page on a real session. The login form is driven the way a person drives it -
// email and password into the real inputs and the real submit - so this covers the auth path and the
// page, not a session injected around the app.
const EMAIL = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
const PASSWORD = process.env.SEED_PASSWORD ?? "";

async function signIn(page: Page, locale: "en" | "ar" = "en") {
  await page.goto(`/${locale}/login`);
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');

  // Wait on the pathname, not a glob: a glob matches `?next=/en/dashboard/activity` inside the login
  // URL itself, so a failed sign-in would satisfy it. On a timeout, put the page's own words in the
  // error - the login form renders the reason it refused, and a bare timeout hides it.
  try {
    await page.waitForFunction(() => !window.location.pathname.endsWith("/login"), undefined, {
      timeout: 45_000,
    });
  } catch {
    const text = await page.evaluate(() => document.body.innerText);
    throw new Error(`sign-in did not leave the login page. The page said: ${text}`);
  }

  await page.goto(`/${locale}/dashboard/activity`);
  await page.waitForFunction(
    (path) => window.location.pathname === path,
    `/${locale}/dashboard/activity`,
    { timeout: 45_000 }
  );
}

// The two terminal states the page can reach, in both locales: rows rendered, or the page's own
// failure copy. Waiting for either is a statement about the page, not about the data - and it is the
// only wait that cannot return early, because the loading state is not one of the two.
// A feed row isolates its user-entered strings in a <bdi> (#660) and the nav does not, so `bdi` is
// present exactly when a row rendered. An href selector is not: the sidebar's own Groups link lives
// under /dashboard/groups too, which is what made the first version of this wait return instantly.
const ROW = "bdi";
const TERMINAL = [
  "Activity could not be loaded.",
  "تعذّر تحميل النشاط.",
  "No activity yet",
  "لا نشاط بعد",
];

async function waitForFeedOutcome(page: Page) {
  try {
    await page.waitForFunction(
      ({ row, terminal }) =>
        document.querySelectorAll(row).length > 0 ||
        terminal.some((copy) => document.body.innerText.includes(copy)),
      { row: ROW, terminal: TERMINAL },
      { timeout: 45_000 }
    );
  } catch {
    const text = await page.evaluate(() => document.body.innerText);
    throw new Error(
      `the feed never reached rows or a failure state within 45s. The page said: ${text}`
    );
  }
}

test("a real session renders the feed, with the collapsed settlement and a day boundary", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);

  await waitForFeedOutcome(page);
  const text = await page.evaluate(() => document.body.innerText);
  expect(text).toContain("Activity");
  // The collapsed settlement carries its step and its time, not a bare age. Its row is clamped to the
  // start of the day, so in the first two hours after midnight its age is minutes rather than hours.
  expect(text).toMatch(/approved · (\d+h ago|just now)/);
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
  await waitForFeedOutcome(page);
  expect(await page.evaluate(() => document.documentElement.dir)).toBe("rtl");
  const text = await page.evaluate(() => document.body.innerText);
  expect(text).not.toMatch(/[\u0660-\u0669]/);
  expect(text).toContain("النشاط");
});
