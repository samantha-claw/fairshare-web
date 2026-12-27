import { test, type Page } from "@playwright/test";

// A probe, not a guard. LEAD wants to know where the split selector's status message sits relative to
// the modal's scroll container, at 390, with an amount typed - on both trees, so the answer says whether
// the geometry is the same before and after the profile change. It asserts nothing; the log decides.

const EMAIL = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
const PASSWORD = process.env.SEED_PASSWORD ?? "";

async function signIn(page: Page, locale: "en" | "ar" = "en") {
  await page.goto(`/${locale}/login`);
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => !window.location.pathname.endsWith("/login"), undefined, { timeout: 45_000 });
}

test.describe("#664 status geometry probe", () => {
  for (const locale of ["en", "ar"] as const) {
    test(`where the status message sits at 390 (${locale})`, async ({ page }) => {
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
      const input = page.locator("#expense-amount");
      await input.waitFor({ state: "visible", timeout: 45_000 });
      await input.fill("1234.50");
      await page.waitForTimeout(800);

      const report = await page.evaluate(() => {
        const dialog = document.querySelector('[role="dialog"]');
        if (dialog === null) return { error: "no dialog" };
        const track = [...dialog.querySelectorAll<HTMLElement>("div")].find((el) =>
          (el.className ?? "").toString().includes("h-1.5")
        );
        if (!track) return { error: "no progress track" };
        const status = track.nextElementSibling as HTMLElement | null;
        if (status === null) return { error: "no status element" };
        // The nearest scrollable ancestor of the status element: computed overflow-y not visible.
        let container: HTMLElement | null = status.parentElement;
        while (container !== null && container !== dialog) {
          const s = getComputedStyle(container);
          if (s.overflowY !== "visible" || s.overflowX !== "visible") break;
          container = container.parentElement;
        }
        const r = (el: HTMLElement) => {
          const b = el.getBoundingClientRect();
          return { top: +b.top.toFixed(1), bottom: +b.bottom.toFixed(1), left: +b.left.toFixed(1), right: +b.right.toFixed(1), height: +b.height.toFixed(1) };
        };
        const c = container === dialog || container === null ? null : container;
        const cRect = c === null ? null : r(c);
        const sRect = r(status);
        return {
          status: { text: (status.textContent ?? "").trim(), class: (status.className ?? "").toString(), rect: sRect },
          container: c === null ? null : {
            class: (c.className ?? "").toString().slice(0, 70),
            rect: cRect,
            scrollTop: c.scrollTop,
            scrollHeight: c.scrollHeight,
            clientHeight: c.clientHeight,
            overflowY: getComputedStyle(c).overflowY,
          },
          dialog: r(dialog as HTMLElement),
          viewport: { height: window.innerHeight },
          statusBelowContainer: cRect === null ? null : sRect.bottom > cRect.bottom,
          statusAboveContainer: cRect === null ? null : sRect.top < cRect.top,
        };
      });
      console.log("geom probe", locale, JSON.stringify(report));
    });
  }
});
