import { test, expect, type Page } from "@playwright/test";

// #740: the worker's `catch` cannot tell a navigation the origin aborted from one made with the
// network down - both are a rejected `fetch` - so the fallback used to settle the question by
// telling the reader they were offline. These cases pin the copy, and separately pin the two
// things the copy change must not break: the 503 from #179 and the offline path itself. Two claims,
// two cases, because "the copy changed" and "offline still works" fail for different reasons.

const FALLBACK = {
  en: { heading: "This page didn\u2019t load", otherCause: "check the address" },
  ar: { heading: "\u062a\u0639\u0630\u0651\u0631 \u062a\u062d\u0645\u064a\u0644 \u0647\u0630\u0647 \u0627\u0644\u0635\u0641\u062d\u0629", otherCause: "\u062a\u062d\u0642\u0651\u0642 \u0645\u0646 \u0627\u0644\u0639\u0646\u0648\u0627\u0646" },
} as const;

// The worker is registered from the root layout in a production build, so a page has to load once
// before the fallback exists. Wait for the worker that actually took control, not for a fixed time.
async function withWorker(page: Page, locale: "en" | "ar") {
  await page.goto(`/${locale}/login`);
  await page.waitForFunction(() => navigator.serviceWorker?.controller != null, undefined, { timeout: 45_000 });
}

test.describe("#740 the offline fallback", () => {
  for (const locale of ["en", "ar"] as const) {
    test(`does not tell the reader they are offline when it cannot know (${locale})`, async ({ page, context }) => {
      await withWorker(page, locale);
      await context.setOffline(true);
      await page.goto(`/${locale}/dashboard/groups`, { waitUntil: "domcontentloaded" });

      // The false claim was the heading, which is what a reader sees first.
      await expect(page.locator("h1")).toHaveText(FALLBACK[locale].heading);
      // And it names the other cause rather than leaving the reader to guess their wifi is broken.
      await expect(page.locator("p")).toContainText(FALLBACK[locale].otherCause);
    });

    test(`still serves the fallback document, at 503, when the network is really gone (${locale})`, async ({ page, context }) => {
      await withWorker(page, locale);
      await context.setOffline(true);
      const response = await page.goto(`/${locale}/dashboard/groups`, { waitUntil: "domcontentloaded" });

      // #179: a fallback is not the thing that was asked for, so it must not answer 200.
      expect(response?.status(), "the fallback answered something other than 503").toBe(503);
      // The path's locale still picks the document, which is the other half of the fallback working.
      expect(await page.locator("html").getAttribute("lang")).toBe(locale);
      await expect(page.locator("h1")).not.toHaveText("");
    });
  }
});
