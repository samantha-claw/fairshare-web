import { test, expect, type Page } from "@playwright/test";
import { ACTIVITY_PAGE_SIZE } from "../hooks/use-activity-feed";

// The two cases the deployed account could not provide, asserted on the seeded stack:
//   1. a settlement's two steps collapse into ONE row that carries the latest step and its time;
//   2. a second page exists, and it does not repeat a row from the first.
const EMAIL = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
const PASSWORD = process.env.SEED_PASSWORD ?? "";
const TABS = { en: "Settlements", ar: "التسويات" } as const;

async function signIn(page: Page, locale: "en" | "ar") {
  await page.goto(`/${locale}/login`);
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => !window.location.pathname.endsWith("/login"), undefined, {
    timeout: 45_000,
  });
}

const rowTexts = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('a[href*="/dashboard/groups/"]')]
      // A row links to one group by id; the bottom nav's "New" link points at /dashboard/groups/new
      // and is not a row. Without this the count is always one too high and the settlement filter
      // reports a phantom third row.
      .filter((a) => /\/dashboard\/groups\/[0-9a-f-]{36}$/.test(a.getAttribute("href") || ""))
      .map((a) => ((a as HTMLElement).innerText || "").replace(/\n/g, " | ").trim())
      .filter((t) => t.length > 0)
  );

for (const locale of ["en", "ar"] as const) {
  test(`${locale}: the settlement's two steps are one row, with its step and its time`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, locale);
    await page.goto(`/${locale}/dashboard/activity`);
    // Wait for the tablist to exist, not for "Loading" to be absent: absence is true before the page
    // paints, which is how the first run clicked nothing and asserted on all 21 rows.
    await page.waitForSelector('[role="tab"]', { timeout: 45_000 });

    await page.evaluate((label) => {
      const tab = [...document.querySelectorAll('[role="tab"]')].find(
        (t) => (t.textContent || "").trim() === label
      );
      (tab as HTMLElement | undefined)?.click();
    }, TABS[locale]);
    // The filter is applied by a state update; wait for the row count to settle rather than for a clock.
    await page
      .waitForFunction(() => document.body.innerText.includes("·"), undefined, { timeout: 15_000 })
      .catch(() => {});
    await page.waitForTimeout(800);

    const rows = await rowTexts(page);
    // The seeded settlement took two steps (recorded, then initiated) under one settlement_id. It must
    // come back as exactly ONE row: two means the collapse failed, zero means the filter lost it. The
    // tab may hold other settlements from the base seed, so this counts the seeded group's rows, not
    // the tab's.
    const seeded = rows.filter((r) => r.includes("Settlement group"));
    expect(seeded).toHaveLength(1);
    // The step and the time travel together: a separator between them, and a relative time after it.
    expect(seeded[0]).toMatch(/·/);
    expect(seeded[0]).toMatch(/\d/);
    // Western digits in both locales (LEAD's #181 ruling).
    expect(seeded[0]).not.toMatch(/[\u0660-\u0669]/);
  });

  test(`${locale}: page two exists and repeats nothing from page one`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, locale);
    await page.goto(`/${locale}/dashboard/activity`);
    await page.waitForSelector('[role="tab"]', { timeout: 45_000 });
    await page.waitForFunction(() => document.querySelectorAll("bdi").length > 0, undefined, {
      timeout: 45_000,
    });

    const first = await rowTexts(page);
    // The page size, not a literal: a seed that grows past a hardcoded 20 fails for a reason that has
    // nothing to do with the code under test.
    expect(first.length).toBe(ACTIVITY_PAGE_SIZE);

    const clicked = await page.evaluate(() => {
      const btn = [...document.querySelectorAll("button")].find((b) =>
        /more|المزيد/i.test(b.textContent || "")
      );
      btn?.click();
      return Boolean(btn);
    });
    expect(clicked).toBe(true);
    await page.waitForTimeout(2500);

    const all = await rowTexts(page);
    // 3 seeded activity rows + 2 settlement steps collapsed to 1 + 25 paging rows = 29 rows over two pages.
    expect(all.length).toBeGreaterThan(ACTIVITY_PAGE_SIZE);
    const counts = new Map<string, number>();
    for (const row of all) counts.set(row, (counts.get(row) ?? 0) + 1);
    const repeated = [...counts.entries()].filter(([, n]) => n > 1);
    expect(repeated).toEqual([]);
  });
}
