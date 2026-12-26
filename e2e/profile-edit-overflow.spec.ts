import { test, expect, type Page } from "@playwright/test";

// #526: the edit profile page scrolled sideways at a 1280 viewport, in both directions, and pushed the
// sidebar out of its column. The acceptance in the issue is a property rather than a pixel: the
// document must not be wider than the viewport and the sidebar must stay inside it, at the widths the
// issue names (1024, 1280, 1440) and one either side of the one it reported, in both locales.
//
// The measurement names what overflows when it fails, and only counts elements that can actually
// extend the document: an element inside an ancestor that clips cannot push the page wider, and this
// page has decorative circles deliberately drawn past the card's edge inside an `overflow-hidden`
// card. Reporting those as the cause would send the next reader to the wrong element.
const EMAIL = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
const PASSWORD = process.env.SEED_PASSWORD ?? "";

const WIDTHS = [1024, 1240, 1280, 1320, 1440];
const HEIGHT = 900;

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

/** The document's width against the viewport's, and what is sticking out of it. */
async function layout(page: Page) {
  return page.evaluate(() => {
    const root = document.documentElement;
    const viewport = root.clientWidth;

    const clipped = (el: HTMLElement): boolean => {
      let node: HTMLElement | null = el.parentElement;
      while (node) {
        const style = getComputedStyle(node);
        if (style.overflowX !== "visible") return true;
        node = node.parentElement;
      }
      return false;
    };

    const describe = (el: HTMLElement): string => {
      const classes = (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean).slice(0, 6).join(".");
      const text = (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
      return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${classes ? `.${classes}` : ""} "${text}"`;
    };

    const stickingOut = Array.from(document.body.querySelectorAll<HTMLElement>("*"))
      .map((el) => ({ el, rect: el.getBoundingClientRect() }))
      .filter(({ el, rect }) => rect.width > 0 && rect.height > 0 && !clipped(el))
      .filter(({ rect }) => rect.right > viewport + 0.5 || rect.left < -0.5)
      .map(({ el, rect }) => `${describe(el)} [${Math.round(rect.left)}..${Math.round(rect.right)}]`)
      .slice(0, 8);

    const aside = document.querySelector("aside");
    const sidebar = aside
      ? (() => {
          const rect = aside.getBoundingClientRect();
          return { left: Math.round(rect.left), right: Math.round(rect.right) };
        })()
      : null;

    return {
      viewport,
      documentWidth: root.scrollWidth,
      bodyWidth: document.body.scrollWidth,
      stickingOut,
      sidebar,
    };
  });
}

test.describe("#526 the edit profile page does not scroll sideways", () => {
  for (const locale of ["ar", "en"] as const) {
    test(`the document fits the viewport at every width (${locale})`, async ({ page }) => {
      await signIn(page, locale);
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: HEIGHT });
        await page.goto(`/${locale}/dashboard/profile/edit`);
        await page.locator("form").first().waitFor({ timeout: 45_000 });

        const measured = await layout(page);
        const where = `${locale} at ${width}px: the document is ${measured.documentWidth} wide against a ${measured.viewport} viewport`;
        expect(measured.documentWidth, `${where}; sticking out: ${measured.stickingOut.join(" | ") || "nothing unclipped"}`).toBeLessThanOrEqual(measured.viewport + 1);

        // The sidebar is a column of the screen, not of the page: it has to sit inside the viewport.
        expect(measured.sidebar, `${locale} at ${width}px rendered no sidebar`).not.toBeNull();
        expect(
          measured.sidebar!.left,
          `${locale} at ${width}px pushed the sidebar's start to ${measured.sidebar!.left}`
        ).toBeGreaterThanOrEqual(-1);
        expect(
          measured.sidebar!.right,
          `${locale} at ${width}px pushed the sidebar's end to ${measured.sidebar!.right}, past the ${measured.viewport} viewport`
        ).toBeLessThanOrEqual(measured.viewport + 1);
      }
    });
  }
});
