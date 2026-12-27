import { test, type Page } from "@playwright/test";

// A probe, not a guard. The first pass measured the Username row with `scrollWidth` against
// `clientWidth`, which are 0 on an inline `<bdi>` by definition - so "no overflow" there was not a
// measurement of anything. This one ranges over the text and reads its client rects: a wrapped value
// stacks rects, an unwrapped one returns a single rect, and either way the widest rect against the row's
// content box is a real comparison. Text is replaced in the DOM only; no data changes.

const EMAIL = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
const PASSWORD = process.env.SEED_PASSWORD ?? "";
const HANDLE = "abcdefghijklmnopqrstuvwxyz1234"; // 30 characters, the `username_length` maximum

async function signIn(page: Page, locale: "en" | "ar" = "en") {
  await page.goto(`/${locale}/login`);
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => !window.location.pathname.endsWith("/login"), undefined, { timeout: 45_000 });
}

test.describe("#445 Username row overflow probe", () => {
  for (const locale of ["en", "ar"] as const) {
    test(`a 30-character handle in the row at 390 (${locale})`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await signIn(page, locale);
      await page.goto(`/${locale}/dashboard/profile`);
      await page.waitForFunction(() => document.querySelector("dl") !== null, undefined, { timeout: 45_000 });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await page.waitForTimeout(600);

      const report = await page.evaluate((handle) => {
        const values = [...document.querySelectorAll("dl bdi")] as HTMLElement[];
        const bdi = values.find((el) => (el.textContent ?? "").trim().startsWith("@")) ?? null;
        if (bdi === null) return { error: "no handle in the row list" };
        const before = bdi.textContent;
        bdi.textContent = `@${handle}`;

        // The row's own box: the nearest ancestor that is a block and has padding or a border.
        let row: HTMLElement | null = bdi.parentElement;
        while (row !== null && getComputedStyle(row).display === "inline") row = row.parentElement;
        const rowStyle = row === null ? null : getComputedStyle(row);
        const rowRect = row === null ? null : row.getBoundingClientRect();
        const padLeft = rowStyle === null ? 0 : parseFloat(rowStyle.paddingLeft) || 0;
        const padRight = rowStyle === null ? 0 : parseFloat(rowStyle.paddingRight) || 0;
        const rowContent = rowRect === null ? null : { left: rowRect.left + padLeft, right: rowRect.right - padRight, width: rowRect.width - padLeft - padRight };

        // A range over the text: one rect per line box when the text wraps, one rect when it does not.
        const range = document.createRange();
        range.selectNodeContents(bdi);
        const rects = [...range.getClientRects()].map((r) => ({ left: +r.left.toFixed(1), right: +r.right.toFixed(1), width: +r.width.toFixed(1) }));
        const widest = rects.reduce((m, r) => Math.max(m, r.width), 0);
        const furthestRight = rects.reduce((m, r) => Math.max(m, r.right), -Infinity);
        const furthestLeft = rects.reduce((m, r) => Math.min(m, r.left), Infinity);

        const result = {
          tag: bdi.tagName.toLowerCase(),
          text: `@${handle}`,
          lines: rects.length,
          rects,
          widestLine: widest,
          rowContent,
          rowScrollWidth: row === null ? null : row.scrollWidth,
          rowClientWidth: row === null ? null : row.clientWidth,
          overflowsRow: rowContent === null ? null : furthestRight > rowContent.right + 0.5 || furthestLeft < rowContent.left - 0.5,
          slack: rowContent === null ? null : +(rowContent.right - furthestRight).toFixed(1),
          whiteSpace: getComputedStyle(bdi).whiteSpace,
          overflowWrap: getComputedStyle(bdi).overflowWrap,
        };
        bdi.textContent = before;
        return result;
      }, HANDLE);
      console.log("row probe", locale, JSON.stringify(report));
    });
  }
});
