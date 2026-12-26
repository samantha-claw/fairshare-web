import { test, expect, type Page } from "@playwright/test";

// #664 and #660 on a real signed-in session, in both locales.
//
// #664: the Arabic UI draws money rows and totals in `font-mono`, and the money *inputs* were the one
// place the class did not win - `[dir="rtl"] input` is (0,1,1) against the utility's (0,1,0), so the
// input painted the Arabic face while the row beside it painted monospace. The check below reads the
// computed font-family off the live input and off a `font-mono` element on the same page, because the
// defect was invisible in the class list and only visible in the painted result.
//
// #660: a user-entered name that starts with a neutral character - `[AUDIT] ...` - renders with the
// bracket at the paragraph's side in an RTL line unless the run is isolated. The check measures where
// `[` lands relative to the first letter of the name, which is the defect stated as a question about
// the name rather than about a box.
const EMAIL = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
const PASSWORD = process.env.SEED_PASSWORD ?? "";

/** The group and expense the seed gives names that start with a bracket. */
const BRACKET_GROUP = "[AUDIT] UI audit 2026-12-12";
const BRACKET_EXPENSE = "[AUDIT] Dinner";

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

/**
 * Where `[` sits relative to the letter after it, inside the element that renders `name`.
 *
 * The element is the deepest one whose text is exactly the name, so a card's wrapper does not answer
 * for it. `before` is correct: the bracket belongs to the start of the name, and in an RTL line an
 * unisolated neutral character resolves to the paragraph and lands after the Latin run instead.
 */
async function bracketPosition(page: Page, name: string) {
  return page.evaluate((wanted) => {
    const candidates = Array.from(document.querySelectorAll("h1,h2,h3,h4,p,span,div"))
      .filter((el) => (el.textContent ?? "").trim() === wanted)
      .sort((a, b) => a.querySelectorAll("*").length - b.querySelectorAll("*").length);
    const el = candidates[0];
    if (!el) return { found: false as const };
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const node = walker.nextNode() as Text | null;
    const text = node?.textContent ?? "";
    const index = text.indexOf("[");
    if (!node || index < 0) return { found: false as const };
    const left = (at: number) => {
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      return range.getBoundingClientRect().left;
    };
    return {
      found: true as const,
      bracket: left(index),
      firstLetter: left(index + 1),
      before: left(index) < left(index + 1),
    };
  }, name);
}

test.describe("#660 a bracket at the start of a name stays with the name", () => {
  for (const locale of ["ar", "en"] as const) {
    test(`dashboard card, activity row and profile (${locale})`, async ({ page }) => {
      await signIn(page, locale);

      // The dashboard's group card is a surface #475 did not sweep.
      await page.goto(`/${locale}/dashboard`);
      await page.getByText(BRACKET_GROUP, { exact: false }).first().waitFor({ timeout: 45_000 });
      const card = await bracketPosition(page, BRACKET_GROUP);
      expect(card.found, `the dashboard did not render "${BRACKET_GROUP}"`).toBe(true);
      expect(card.before, `the bracket landed after the name in the dashboard card: ${JSON.stringify(card)}`).toBe(true);

      // The activity feed: an expense name that starts with a bracket.
      await page.goto(`/${locale}/dashboard/activity`);
      await page.getByText(BRACKET_EXPENSE, { exact: false }).first().waitFor({ timeout: 45_000 });
      const row = await bracketPosition(page, BRACKET_EXPENSE);
      expect(row.found, `the activity feed did not render "${BRACKET_EXPENSE}"`).toBe(true);
      expect(row.before, `the bracket landed after the expense name in the activity feed: ${JSON.stringify(row)}`).toBe(true);

      // The profile page's group list, which is where the deployed pass found it.
      await page.goto(`/${locale}/dashboard/profile`);
      await page.getByText(BRACKET_GROUP, { exact: false }).first().waitFor({ timeout: 45_000 });
      const profile = await bracketPosition(page, BRACKET_GROUP);
      expect(profile.found, `the profile page did not render "${BRACKET_GROUP}"`).toBe(true);
      expect(profile.before, `the bracket landed after the name on the profile page: ${JSON.stringify(profile)}`).toBe(true);
    });
  }
});

test.describe("#664 a money input keeps font-mono in Arabic", () => {
  for (const locale of ["ar", "en"] as const) {
    test(`the expense amount input paints the same face as a money row (${locale})`, async ({ page }) => {
      await signIn(page, locale);
      await page.goto(`/${locale}/dashboard`);
      await page.getByText(BRACKET_GROUP, { exact: false }).first().click();
      await page.waitForFunction(() => /\/dashboard\/groups\/[0-9a-f-]{36}/.test(window.location.pathname), undefined, {
        timeout: 45_000,
      });

      // What `.font-mono` paints on this page, read off a live element carrying the class rather than
      // off a stylesheet rule: the point of the check is the cascade, so the comparison has to come
      // from the same document and the same stylesheet as the input. The probe is removed again.
      const rowFamily = await page.evaluate(() => {
        const probe = document.createElement("span");
        probe.className = "font-mono";
        probe.textContent = "0";
        document.body.appendChild(probe);
        const family = getComputedStyle(probe).fontFamily;
        probe.remove();
        return family;
      });
      expect(rowFamily, "the page has no stylesheet for .font-mono").toBeTruthy();

      // "Add Expense" is an option inside the floating action menu, and that component renders its
      // options only while it is open, so the toggle comes first. Both labels are matched in both
      // languages, the same way the option's own label is below.
      const menuToggle = page
        .getByRole("button", { name: /toggle action menu|تبديل قائمة الإجراءات/i })
        .first();
      await menuToggle.waitFor({ timeout: 45_000 });
      await menuToggle.click();

      const addExpense = page.getByRole("button", { name: /add expense|إضافة مصروف/i }).first();
      await addExpense.waitFor({ timeout: 45_000 });
      await addExpense.click();
      const input = page.locator("#expense-amount");
      await input.waitFor({ timeout: 45_000 });
      const inputFamily = await input.evaluate((el) => getComputedStyle(el).fontFamily);

      expect(inputFamily, `the amount input painted ${inputFamily} while the money row beside it painted ${rowFamily}`).toBe(rowFamily);
    });
  }
});
