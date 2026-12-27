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
            const scroller = [...document.querySelectorAll("div")].find((el) => {
              const style = getComputedStyle(el);
              return style.overflowY === "auto" && el.scrollHeight > el.clientHeight + 1;
            }) as HTMLElement | undefined;
            if (scroller === undefined) return null;
            const navTop = bar.getBoundingClientRect().top;
            return {
              paddingBottom: parseFloat(getComputedStyle(scroller).paddingBottom) || 0,
              roomBelowBar: +(window.innerHeight - navTop).toFixed(1),
              clearsBar: (parseFloat(getComputedStyle(scroller).paddingBottom) || 0) >= window.innerHeight - navTop - 0.5,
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
      expect(reading!.scrollPaddingBottom, "no scrollable page region to measure the reservation against").not.toBeNull();
      expect(
        reading!.scrollPaddingBottom!.clearsBar,
        `the shell reserves ${reading!.scrollPaddingBottom!.paddingBottom}px below the content but the bar's top edge leaves ${reading!.scrollPaddingBottom!.roomBelowBar}px of it`
      ).toBe(true);
      console.log("nav inset", locale, JSON.stringify(reading));
    });
  }
});
