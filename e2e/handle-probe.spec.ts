import { test, type Page } from "@playwright/test";

// A probe, not a guard. #445 says a maximum-length handle overflows its row, measured against the
// profile header that #722 deleted. This measures the handle where it renders now - the card's header
// handle and the Username row - at 390, in both locales, with a 30-character handle written into the
// DOM only. No data is changed: the element's text is replaced and the page is thrown away.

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

test.describe("#445 handle overflow probe", () => {
  for (const locale of ["en", "ar"] as const) {
    test(`a 30-character handle at 390 (${locale})`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await signIn(page, locale);
      await page.goto(`/${locale}/dashboard/profile`);
      await page.waitForFunction(() => document.querySelector("dl") !== null, undefined, { timeout: 45_000 });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await page.waitForTimeout(600);

      const report = await page.evaluate((handle) => {
        const measure = (el: HTMLElement | null, label: string) => {
          if (el === null) return { label, missing: true };
          const before = el.textContent;
          el.textContent = el.tagName.toLowerCase() === "bdi" && (before ?? "").startsWith("@") ? `@${handle}` : handle;
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          // The card is the nearest ancestor with a border; its padding box is what must contain the text.
          let card: HTMLElement | null = el.parentElement;
          while (card !== null && getComputedStyle(card).borderTopWidth === "0px") card = card.parentElement;
          const cardRect = card === null ? null : card.getBoundingClientRect();
          const cardPadRight = card === null ? 0 : parseFloat(getComputedStyle(card).paddingRight) || 0;
          const cardPadLeft = card === null ? 0 : parseFloat(getComputedStyle(card).paddingLeft) || 0;
          const result = {
            label,
            tag: el.tagName.toLowerCase(),
            class: (el.className ?? "").toString(),
            textWidth: +rect.width.toFixed(1),
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
            overflowsSelf: el.scrollWidth > el.clientWidth + 1,
            whiteSpace: style.whiteSpace,
            overflowWrap: style.overflowWrap,
            wordBreak: style.wordBreak,
            textOverflow: style.textOverflow,
            rect: { left: +rect.left.toFixed(1), right: +rect.right.toFixed(1) },
            cardContent: cardRect === null ? null : { left: +(cardRect.left + cardPadLeft).toFixed(1), right: +(cardRect.right - cardPadRight).toFixed(1) },
            spillsCard: cardRect === null ? null : rect.right > cardRect.right - cardPadRight + 0.5 || rect.left < cardRect.left + cardPadLeft - 0.5,
          };
          el.textContent = before;
          return result;
        };
        const headerHandle = document.querySelector('bdi[dir="ltr"]') as HTMLElement | null;
        const rowValues = [...document.querySelectorAll("dl bdi")] as HTMLElement[];
        const rowHandle = rowValues.find((el) => (el.textContent ?? "").startsWith("@")) ?? null;
        return { header: measure(headerHandle, "card header handle"), row: measure(rowHandle, "Username row value") };
      }, HANDLE);
      console.log("handle probe", locale, JSON.stringify(report));
    });
  }
});
