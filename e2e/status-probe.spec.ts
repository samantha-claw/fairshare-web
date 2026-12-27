import { test, type Page } from "@playwright/test";

// A probe, not a guard. The money frames show a message under the split row's progress track in both
// locales and nobody has read what either says. This prints, per locale, the status element's text, its
// computed background, the bar's width, and the raw class list - then the question is whether the two
// locales are equivalent rather than whether they look it.

const EMAIL = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
const PASSWORD = process.env.SEED_PASSWORD ?? "";

async function signIn(page: Page, locale: "en" | "ar" = "en") {
  await page.goto(`/${locale}/login`);
  await page.fill("#email", EMAIL);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => !window.location.pathname.endsWith("/login"), undefined, { timeout: 45_000 });
}

test.describe("#664 status probe", () => {
  for (const locale of ["en", "ar"] as const) {
    test(`what the split selector reports after typing an amount (${locale})`, async ({ page }) => {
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

      // The amount is typed, not assumed: the previous probe never filled the field and so measured the
      // modal before the progress track existed at all.
      await input.fill("1234.50");
      await page.waitForTimeout(800);

      const report = await page.evaluate(() => {
        const dialog = document.querySelector('[role="dialog"]');
        if (dialog === null) return { error: "no dialog" };
        // The progress block: a wrapper whose first child is the `h-1.5` track. The status element is
        // the sibling right after the track, which is what the question asks for.
        const track = [...dialog.querySelectorAll<HTMLElement>("div")].find((el) =>
          (el.className ?? "").toString().includes("h-1.5")
        );
        if (!track) return { error: "no progress track" };
        const wrapper = track.parentElement as HTMLElement;
        const fill = track.firstElementChild as HTMLElement | null;
        const status = track.nextElementSibling as HTMLElement | null;
        const read = (el: HTMLElement | null) => {
          if (el === null) return null;
          const s = getComputedStyle(el);
          return {
            tag: el.tagName.toLowerCase(),
            class: (el.className ?? "").toString(),
            text: (el.textContent ?? "").trim(),
            background: s.backgroundColor,
            color: s.color,
          };
        };
        return {
          wrapperClass: (wrapper.className ?? "").toString(),
          bar: fill === null ? null : { styleWidth: fill.getAttribute("style"), class: (fill.className ?? "").toString(), background: getComputedStyle(fill).backgroundColor },
          trackBackground: getComputedStyle(track).backgroundColor,
          status: read(status),
          siblingCount: wrapper.children.length,
        };
      });
      console.log("status probe", locale, JSON.stringify(report));
    });
  }
});
