import { test, type Page } from "@playwright/test";

// A probe, not a guard. The money captures show a thin grey bar under the split-type row at 390, and
// #721's measurement says that row does not overflow at the same width. This run prints the geometry
// that decides which is true: the row's own scroll sizes, what is painted at the bar's coordinates, and
// the same for every ancestor up to the dialog. It asserts nothing; the log is the result.

const EMAIL = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
const PASSWORD = process.env.SEED_PASSWORD ?? "";

async function signIn(page: Page, locale: "en" | "ar" = "en") {
  await page.goto(`/${locale}/login`);
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => !window.location.pathname.endsWith("/login"), undefined, { timeout: 45_000 });
}

test.describe("#379 scrollbar probe", () => {
  for (const locale of ["en", "ar"] as const) {
    test(`what is under the split row at 390 (${locale})`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await signIn(page, locale);
      await page.goto(`/${locale}/dashboard`);
      await page.waitForFunction(
        () => [...document.querySelectorAll('a[href*="/dashboard/groups/"]')].some((a) => /[0-9a-f-]{36}/.test(a.getAttribute("href") ?? "")),
        undefined,
        { timeout: 45_000 }
      );
      await page.evaluate(() => {
        const re = /\/dashboard\/groups\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:[/?#]|$)/;
        const anchor = [...document.querySelectorAll<HTMLAnchorElement>('a[href*="/dashboard/groups/"]')].find((a) =>
          re.test(a.getAttribute("href") ?? "")
        );
        anchor?.click();
      });
      await page.waitForFunction(() => /\/dashboard\/groups\/[0-9a-f-]{36}/.test(window.location.pathname), undefined, {
        timeout: 45_000,
      });
      const menuToggle = page.getByRole("button", { name: /toggle action menu|تبديل قائمة الإجراءات/i }).first();
      await menuToggle.waitFor({ timeout: 45_000 });
      await menuToggle.click();
      const addExpense = page.getByRole("button", { name: /add expense|إضافة مصروف/i }).first();
      await addExpense.waitFor({ timeout: 45_000 });
      await addExpense.click();
      await page.locator("#expense-amount").waitFor({ state: "visible", timeout: 45_000 });
      await page.locator("#expense-amount").fill("1234.50");
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await page.waitForTimeout(400);

      const report = await page.evaluate(() => {
        const dialog = document.querySelector('[role="dialog"]');
        if (dialog === null) return { error: "no dialog" };
        // The split row: the box whose buttons all stretch and that is a scroll box itself.
        const rows = [...dialog.querySelectorAll<HTMLElement>("div")].filter((el) => {
          const buttons = [...el.querySelectorAll<HTMLElement>('button[type="button"]')];
          if (buttons.length < 2) return false;
          if (!buttons.every((b) => getComputedStyle(b).flexGrow === "1")) return false;
          const s = getComputedStyle(el);
          return s.overflowX !== "visible" || s.overflowY !== "visible";
        });
        const describe = (el: HTMLElement) => {
          const s = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return {
            tag: el.tagName.toLowerCase(),
            class: (el.className ?? "").toString().slice(0, 70),
            overflowX: s.overflowX,
            overflowY: s.overflowY,
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
            offsetWidth: el.offsetWidth,
            scrollHeight: el.scrollHeight,
            clientHeight: el.clientHeight,
            offsetHeight: el.offsetHeight,
            scrollbarX: el.offsetHeight - el.clientHeight,
            scrollbarY: el.offsetWidth - el.clientWidth,
            rect: { left: +r.left.toFixed(1), right: +r.right.toFixed(1), top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1) },
          };
        };
        const row = rows[0];
        const rowInfo = row ? describe(row) : null;
        // What is painted in the band just under the row, across the modal's width.
        const probes: unknown[] = [];
        if (row) {
          const r = row.getBoundingClientRect();
          for (const dy of [1, 2, 4, 6, 10]) {
            const y = Math.min(r.bottom + dy, window.innerHeight - 1);
            for (const fx of [0.1, 0.5, 0.9]) {
              const x = r.left + (r.right - r.left) * fx;
              const hit = document.elementFromPoint(x, y) as HTMLElement | null;
              probes.push({
                dy,
                fx,
                hit: hit === null ? null : { tag: hit.tagName.toLowerCase(), class: (hit.className ?? "").toString().slice(0, 60) },
              });
            }
          }
        }
        // Ancestors of the row, up to the dialog, with the same numbers.
        const ancestors: unknown[] = [];
        let node = row?.parentElement ?? null;
        while (node !== null && node !== dialog) {
          ancestors.push(describe(node));
          node = node.parentElement;
        }
        return { row: rowInfo, probes, ancestors, dialog: describe(dialog as HTMLElement) };
      });
      console.log("scrollbar probe", locale, JSON.stringify(report));
    });
  }
});
