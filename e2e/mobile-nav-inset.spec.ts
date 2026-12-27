import { test, expect, type Page } from "@playwright/test";

// #170, the rendered half. `env(safe-area-inset-bottom)` is 0 in every browser without a cutout, so what
// this can prove is the fallback path: with no inset the bar sits exactly 1rem above the bottom edge, the
// same place it sat before the change. The inset path itself is unobservable in this harness and is
// stated as a gap rather than claimed.

const EMAIL = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
const PASSWORD = process.env.SEED_PASSWORD ?? "";

async function signIn(page: Page, locale: "en" | "ar" = "en") {
  await page.goto(`/${locale}/login`);
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => !window.location.pathname.endsWith("/login"), undefined, { timeout: 45_000 });
}

test.describe("#170 the mobile bar clears the home indicator", () => {
  for (const locale of ["en", "ar"] as const) {
    test(`sits 1rem above the bottom where there is no inset (${locale})`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await signIn(page, locale);
      await page.goto(`/${locale}/dashboard`);
      const nav = page.locator("nav").filter({ has: page.locator("a") }).last();
      await nav.waitFor({ state: "visible", timeout: 45_000 });
      await page.waitForTimeout(500);

      const reading = await page.evaluate(() => {
        const navs = [...document.querySelectorAll("nav")].filter((n) => getComputedStyle(n).position === "fixed");
        const bar = navs[navs.length - 1] as HTMLElement | undefined;
        if (bar === undefined) return null;
        const rect = bar.getBoundingClientRect();
        const style = getComputedStyle(bar);
        return {
          computedBottom: style.bottom,
          gapFromViewportBottom: +(window.innerHeight - rect.bottom).toFixed(1),
          insetSupport: CSS.supports("bottom", "env(safe-area-inset-bottom)"),
          // The shell's reservation, measured rather than asserted as a class string: the scroll area's
          // computed bottom padding has to clear the bar's top edge, or a page's last row sits under it.
          scrollPaddingBottom: (() => {
            // The shell's scroll region, found by what it is rather than by whether it currently
            // overflows: a short page does not scroll, and the first version of this only matched
            // elements whose scrollHeight exceeded their clientHeight, so it found nothing and failed
            // the case for the fixture's reason instead of the page's.
            const scrollers = [...document.querySelectorAll<HTMLElement>("div")].filter((el) => {
              const style = getComputedStyle(el);
              return style.overflowY === "auto" || style.overflowY === "scroll";
            });
            const scroller = scrollers.sort(
              (a, b) => (parseFloat(getComputedStyle(b).paddingBottom) || 0) - (parseFloat(getComputedStyle(a).paddingBottom) || 0)
            )[0];
            if (scroller === undefined) return null;
            const navTop = bar.getBoundingClientRect().top;
            const paddingBottom = parseFloat(getComputedStyle(scroller).paddingBottom) || 0;
            return {
              paddingBottom,
              roomBelowBar: +(window.innerHeight - navTop).toFixed(1),
              clearsBar: paddingBottom >= window.innerHeight - navTop - 0.5,
            };
          })(),
        };
      });
      expect(reading, "no fixed nav on the dashboard at 390").not.toBeNull();
      expect(reading!.computedBottom, `computed bottom was ${reading!.computedBottom}`).toBe("16px");
      expect(reading!.gapFromViewportBottom, "the bar is not 16px above the bottom edge").toBeCloseTo(16, 0);
      expect(reading!.insetSupport, "this browser does not parse env() at all").toBe(true);
      // The shell's claim, as geometry: the scroll area's bottom padding has to cover everything below
      // the bar's top edge, or the last row of a page ends up underneath the bar.
      //
      // The limit, in the case rather than in a reviewer's head: this measures the reservation, and the
      // padding and the bar's top edge are real numbers whether or not the page scrolls. The overlap
      // itself - a last row actually sitting under the bar - is only observable on a page tall enough to
      // overflow, which the dashboard at 390 is not.
      expect(reading!.scrollPaddingBottom, "no scrollable page region to measure the reservation against").not.toBeNull();
      expect(
        reading!.scrollPaddingBottom!.clearsBar,
        `the shell reserves ${reading!.scrollPaddingBottom!.paddingBottom}px below the content but the bar's top edge leaves ${reading!.scrollPaddingBottom!.roomBelowBar}px of it`
      ).toBe(true);
      console.log("nav inset", locale, JSON.stringify(reading));
    });
  }
});
