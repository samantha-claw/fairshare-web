import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";

// #528 rendered leg: signed-in captures of the surfaces the direction sweep touched. Runs in CI
// because the local stack needs Docker; the seed creates the user through GoTrue and this signs in
// through the app's own login form, so no credential is stored anywhere.
const EMAIL = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
const PASSWORD = process.env.SEED_PASSWORD ?? "";
const GROUP = "22222222-2222-4222-8222-222222222222";
const OUT = "test-results/captures";

const SURFACES: Array<{ name: string; path: string }> = [
  { name: "dashboard", path: "/dashboard" },
  { name: "settings", path: "/dashboard/settings" },
  { name: "profile", path: "/dashboard/profile" },
  { name: "friends", path: "/dashboard/friends" },
  { name: "friends-add", path: "/dashboard/friends/add" },
  { name: "groups", path: "/dashboard/groups" },
  { name: "group-detail", path: `/dashboard/groups/${GROUP}` },
  { name: "notifications", path: "/dashboard/notifications" },
];

async function signIn(page: Page, locale: "en" | "ar") {
  await page.goto(`/${locale}/login`);
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => !window.location.pathname.endsWith("/login"), undefined, {
    timeout: 45_000,
  });
}

async function readDirection(page: Page) {
  return page.evaluate(() => {
    const inputs = [...document.querySelectorAll("input")].map((i) => {
      const r = i.getBoundingClientRect();
      const icon = i.parentElement?.querySelector("svg");
      const ir = icon?.getBoundingClientRect();
      return {
        id: i.id || i.type,
        inputLeft: Math.round(r.left),
        inputRight: Math.round(r.right),
        iconSide: ir ? (ir.left + ir.width / 2 < r.left + r.width / 2 ? "left" : "right") : null,
      };
    });
    const offscreen = [...document.querySelectorAll("*")].some((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && (r.left < -2 || r.right > window.innerWidth + 2);
    });
    return {
      dir: document.documentElement.dir,
      docScrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      anyElementOutsideViewport: offscreen,
      inputs,
    };
  });
}

for (const locale of ["en", "ar"] as const) {
  for (const width of [390, 1280]) {
    test(`${locale} ${width}: every surface the sweep touched`, async ({ page }) => {
      mkdirSync(OUT, { recursive: true });
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await signIn(page, locale);

      const readings: Record<string, unknown> = {};
      for (const surface of SURFACES) {
        await page.goto(`/${locale}${surface.path}`);
        // A real content signal before the screenshot: the page's own heading. Absence of "Loading"
        // passes before the page paints, which is how the first set caught skeletons.
        await page.waitForFunction(() => document.querySelectorAll("h1, h2").length > 0, undefined, {
          timeout: 30_000,
        });
        await page.waitForTimeout(700);
        readings[surface.name] = await readDirection(page);
        await page.screenshot({ path: `${OUT}/${surface.name}-${locale}-${width}.png`, fullPage: true });
      }
      test.info().attach("readings.json", {
        body: JSON.stringify(readings, null, 2),
        contentType: "application/json",
      });
      expect(Object.keys(readings)).toHaveLength(SURFACES.length);
    });
  }
}
