import { test, expect, type Page } from "@playwright/test";

// #664 and #660 on a real signed-in session, in both locales.
//
// #664: the Arabic UI draws money rows and totals in `font-mono`, and the money *inputs* were the one
// place the class did not win - `[dir="rtl"] input` is (0,1,1) against the utility's (0,1,0), so the
// input painted the Arabic face while the row beside it painted monospace.
//
// The first version of this check compared the input's computed font-family against a `font-mono`
// element on the same page, and it passed on a build where neither painted monospace at all: the
// theme's `--font-mono` read a variable nothing ever defined, so both sides fell back to the text face
// and agreed with each other. Two elements that share a fault cannot tell a fix from that fault. What
// follows asserts the painted property instead - in a monospace face four `1` and four `0` are the same
// width - which holds only if the class resolves to a monospace face, and fails loudly when it does not.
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

/**
 * What an element actually paints: the family it resolves to, and the width of `1111` against `0000`
 * in that family.
 *
 * The widths are measured on a probe styled with the element's own computed font, so the number is what
 * the browser draws for those digits inside that element - not what a stylesheet claims. Equal widths
 * mean a monospace face; in Inter four `1` measured 51.75px against four `0` at 80.92px on the live
 * build, which is how the inert rule was caught.
 */
async function monoEvidence(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`nothing at ${sel}`);
    const style = getComputedStyle(el);
    const measure = (text: string) => {
      const probe = document.createElement("span");
      probe.style.position = "absolute";
      probe.style.left = "-9999px";
      probe.style.top = "0";
      probe.style.whiteSpace = "pre";
      probe.style.fontFamily = style.fontFamily;
      probe.style.fontSize = style.fontSize;
      probe.style.fontWeight = style.fontWeight;
      probe.style.fontStyle = style.fontStyle;
      probe.style.letterSpacing = style.letterSpacing;
      probe.textContent = text;
      document.body.appendChild(probe);
      const width = probe.getBoundingClientRect().width;
      probe.remove();
      return width;
    };
    return {
      family: style.fontFamily,
      bodyFamily: getComputedStyle(document.body).fontFamily,
      ones: measure("1111"),
      zeros: measure("0000"),
    };
  }, selector);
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

      // #660 on the live build: the dashboard renders the group's name in more than one widget, and the
      // first sweep isolated only the card - the overview widget's recent-expenses row drew the name
      // unisolated, because its expression is a fallback rather than a bare `{x.name}`. So every element
      // on this page whose whole text is this name has to be an isolating one, and there has to be more
      // than one of them.
      const dashboard = await page.evaluate((name) => {
        const matches = Array.from(document.querySelectorAll("bdi")).filter(
          (el) => (el.textContent ?? "").trim() === name
        );
        const misplaced = matches
          .map((el) => {
            const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            const node = walker.nextNode();
            const text = node?.textContent ?? "";
            const index = text.indexOf("[");
            if (!node || index < 0) return null;
            const left = (at: number) => {
              const range = document.createRange();
              range.setStart(node, at);
              range.setEnd(node, at + 1);
              return range.getBoundingClientRect().left;
            };
            return left(index) < left(index + 1) ? null : text;
          })
          .filter((value): value is string => value !== null);
        return { count: matches.length, misplaced };
      }, BRACKET_GROUP);
      expect(dashboard.misplaced, `the dashboard rendered the bracket after the name in ${dashboard.misplaced.length} place(s)`).toEqual([]);
      expect(
        dashboard.count,
        "the dashboard isolated the group's name in fewer than two places: the bento card and the overview widget's recent-expenses row both render it"
      ).toBeGreaterThanOrEqual(2);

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

test.describe("#664 a money face resolves to monospace, in both locales", () => {
  for (const locale of ["ar", "en"] as const) {
    test(`a money row and the amount input both paint a monospace face (${locale})`, async ({ page }) => {
      await signIn(page, locale);
      // The face has to be the loaded one, not a fallback that has not swapped in yet.
      await page.evaluate(() => document.fonts.ready.then(() => undefined));

      // Surface one: the utility itself, on an element this check creates. It is deliberately not a
      // rendered money row - a row only appears when the seed's data carries an amount, which would
      // make this case fail for the fixture's reason rather than for the face's.
      await page.goto(`/${locale}/dashboard`);
      await page.evaluate(() => {
        const probe = document.createElement("span");
        probe.id = "mono-probe";
        probe.className = "font-mono";
        probe.textContent = "0";
        document.body.appendChild(probe);
      });
      const utility = await monoEvidence(page, "#mono-probe");
      await page.evaluate(() => document.getElementById("mono-probe")?.remove());

      // Surface two: the expense amount input, which is the element the RTL rule exists for.
      await page.goto(`/${locale}/dashboard`);
      await page.getByText(BRACKET_GROUP, { exact: false }).first().click();
      await page.waitForFunction(() => /\/dashboard\/groups\/[0-9a-f-]{36}/.test(window.location.pathname), undefined, {
        timeout: 45_000,
      });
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
      const field = await monoEvidence(page, "#expense-amount");

      // The assertion that separates a working face from a broken one: in a monospace face four `1`
      // and four `0` are the same width. When the theme's token resolves to nothing both elements
      // inherit the text face and the digits differ, which is what the live build did. Comparing the
      // two elements to each other cannot see that, because the same fault moves both.
      for (const [where, evidence] of [
        ["the font-mono utility", utility],
        ["the expense amount input", field],
      ] as const) {
        expect(evidence.family, `${where} painted with no font-family at all`).toBeTruthy();
        // A class that resolves to nothing looks exactly like a class that is absent: the declaration is
        // dropped and the element inherits the page's text family. So the resolved family has to differ
        // from the body's own - that is the cheapest check that the utility did anything at all.
        expect(
          evidence.family,
          `${where} resolved to the page's text family (${evidence.bodyFamily}), which is what a dropped declaration looks like`
        ).not.toBe(evidence.bodyFamily);
        expect(
          Math.abs(evidence.ones - evidence.zeros),
          `${where} painted "1111" at ${evidence.ones.toFixed(2)}px and "0000" at ${evidence.zeros.toFixed(2)}px in ${evidence.family} - a proportional face, so font-mono did not resolve`
        ).toBeLessThan(0.5);
      }
    });
  }
});
