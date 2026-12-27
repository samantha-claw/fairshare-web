import { test, type Page } from "@playwright/test";

// #661 sign-off captures. Not an assertion: this branch exists to hand back pictures of the one-card
// profile as the seeded app renders it, in both locales, so the review is of the real page rather than
// of a stub. It never merges - the branch is a camera, and `e2e/profile-capture.spec.ts` plus the
// `if: always()` upload step are the whole of it.
//
// The page is the frozen approved head: this branch is cut from `e3d4012a`, the commit every check on
// #722 was read at, so what is in the picture is the code that was confirmed.

const EMAIL = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
const PASSWORD = process.env.SEED_PASSWORD ?? "";

async function signIn(page: Page, locale: "en" | "ar" = "en") {
  await page.goto(`/${locale}/login`);
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => !window.location.pathname.endsWith("/login"), undefined, { timeout: 45_000 });
}

// Two widths, both locales: the card at desktop, and the same card at 390 - the width the tab-strip
// checks use, so "narrow" means one number across this lane. The card's row list and its action row
// reflow below `sm`, which a desktop frame cannot show.
const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "narrow", width: 390, height: 844 },
] as const;

test.describe("#661 profile captures", () => {
  for (const locale of ["en", "ar"] as const) {
  for (const viewport of VIEWPORTS) {
    test(`the profile as the seeded app renders it (${locale}, ${viewport.name})`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await signIn(page, locale);
      await page.goto(`/${locale}/dashboard/profile`);

      // The page's own content, not the shell: the two trees this spec runs against render different
      // components, so the wait is on the main region having text rather than on a control that only one
      // of them has. Waiting on a `dl` was the first version and it never resolves on the older tree.
      await page.waitForFunction(
        () => {
          const main = document.querySelector("main");
          return main !== null && (main.textContent ?? "").trim().length > 40;
        },
        undefined,
        { timeout: 45_000 }
      );
      // #664's money face has to have swapped in before the picture is taken, or the capture shows a
      // fallback and the sign-off argues about the wrong font.
      await page.evaluate(() => document.fonts.ready);
      // Long enough for the shell's transitions to settle: the first version waited 400ms and the
      // bottom tab bar was still moving, which showed up as a pixel difference between two runs of the
      // same tree rather than as anything the change did.
      await page.waitForTimeout(2000);

      await page.screenshot({ path: `test-results/captures/profile-${locale}-${viewport.name}.png`, fullPage: true });
    });
  }
  }
});
