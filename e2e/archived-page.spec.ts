import { test, expect, type Page } from "@playwright/test";

// #477, the harness half: the archived page shipped unreachable and the E2E suite passed both before
// and after the fix, because nothing in it visited the page. This spec visits it the way a reader
// does - from the sidebar entry, not by typing the URL - so the link and the route are both proven.
// Typing the URL would have caught the middleware defect too, but it would leave the entry points
// that were reported broken unproven, and those are what a reader actually uses.
const EMAIL = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
const PASSWORD = process.env.SEED_PASSWORD ?? "";

async function signIn(page: Page, locale: "en" | "ar" = "en") {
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

// The not-found copy comes from `groups.groupNotFound`, which is what `app/not-found.tsx` renders - not
// the longer sentence in `joinGroupConfirmModal.groupNotFound`, which this page never prints. An
// absence assertion is only worth having if the string it looks for is the one that would appear.
const COPY = {
  en: { heading: "Archived groups", notFound: "Group not found" },
  ar: { heading: "المجموعات المؤرشفة", notFound: "المجموعة غير موجودة" },
} as const;

for (const locale of ["en", "ar"] as const) {
  test(`the sidebar's ${locale} entry opens the archived page, not the not-found card`, async ({ page }) => {
    // The sidebar is `hidden md:flex`, so a desktop viewport is what a reader with the nav sees.
    await page.setViewportSize({ width: 1280, height: 800 });
    await signIn(page, locale);
    await page.goto(`/${locale}/dashboard/groups`);

    const entry = page.locator(`a[href$="/dashboard/groups/archived"]`).first();
    await expect(entry, "the sidebar has no link to the archived page").toBeVisible();
    await entry.click();

    // The pathname, not a glob: a glob matches the login URL's own `?next=` and would pass a failed
    // sign-in. A middleware rewrite keeps the original pathname, so the heading below is the assertion
    // that separates the page from the not-found card.
    await page.waitForFunction(
      (path) => window.location.pathname === path,
      `/${locale}/dashboard/groups/archived`,
      { timeout: 45_000 }
    );

    // One of the page's two terminal states - the list rendered, or its own empty state - both of
    // which carry the heading. The loading state does not, so this cannot return early.
    await page.waitForFunction(
      (heading) => document.body.innerText.includes(heading),
      COPY[locale].heading,
      { timeout: 45_000 }
    );

    const text = await page.evaluate(() => document.body.innerText);
    expect(text, "the archived page did not render its own heading").toContain(COPY[locale].heading);
    expect(text, "the route answered with the not-found card").not.toContain(COPY[locale].notFound);
  });
}

test("a malformed group id still reaches the not-found card", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);
  // The exemption is for real routes only: a segment that is neither a static route nor a UUID is
  // still settled by the middleware, and this is the case that proves it stayed that way.
  const response = await page.goto("/en/dashboard/groups/not-a-uuid");
  expect(response?.status(), "a malformed id did not answer 404").toBe(404);
  const text = await page.evaluate(() => document.body.innerText);
  expect(text).toContain("Group not found");
});
