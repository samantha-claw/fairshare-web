import { test, expect, type Locator, type Page } from "@playwright/test";

// #633: on the rendered page, the description field's counter sat inside its `<label>`, so the field's
// accessible name was "Description 519/500" and changed on every keystroke. The settings modal already
// did it the other way - the counter as a sibling, wired through `aria-describedby`.
//
// The name assertions read the accessible name out of the accessibility tree the way a screen reader
// reads it, not out of the markup: `getByRole("textbox", { name, exact: true })` runs the browser's own
// name computation, so a counter left inside the label fails here even though the JSX looks right. The
// counter must still be announced, as a description, which is the second assertion. The required-state
// check in the same case is a DOM read rather than a tree read; the helper below says exactly what it
// reads.
//
// The over-length state is the other half: before #633 it was invisible until Save was pressed. It has
// to be on screen while the reader is typing, the field has to say it is invalid, and the form must not
// offer to submit.
const EMAIL = process.env.E2E_EMAIL ?? "e2e@fairshare.test";
const PASSWORD = process.env.SEED_PASSWORD ?? "";
const BRACKET_GROUP = "[AUDIT] UI audit 2026-12-12";

const COPY = {
  en: { name: "Group Name", description: "Description", tooLong: /is too long/i },
  ar: { name: "اسم المجموعة", description: "الوصف", tooLong: /طويل جداً/ },
} as const;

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
 * The field's own required state: the DOM `required` property, or the `aria-required` attribute.
 *
 * This is a DOM read, not the accessibility tree's computed state. What it proves is that the
 * requirement is stated on the field rather than only drawn as an asterisk beside it.
 */
async function isRequired(field: Locator): Promise<boolean> {
  return field.evaluate((el) => {
    const input = el as HTMLInputElement;
    return input.required === true || el.getAttribute("aria-required") === "true";
  });
}

test.describe("#633 the field's accessible name is its label", () => {
  for (const locale of ["ar", "en"] as const) {
    test(`the create form's name and description fields are named by their labels alone (${locale})`, async ({
      page,
    }) => {
      await signIn(page, locale);
      await page.goto(`/${locale}/dashboard/groups/new`);
      const copy = COPY[locale];

      // The name is required and the description is not, and both of those are stated on the field
      // rather than carried by the copy, so the requirement cannot quietly live only in the asterisk
      // the eye sees.
      for (const [label, countId, required] of [
        [copy.name, "group-name-count", true],
        [copy.description, "group-description-count", false],
      ] as const) {
        // Exactly one textbox carries this name, and it is the field: if the counter were back inside
        // the label the name would be "Description 519/500" and this would find nothing.
        const field = page.getByRole("textbox", { name: label, exact: true });
        await expect(field, `no textbox is named exactly "${label}" on the create form`).toHaveCount(1);

        // Required-ness is stated on the field, not carried by a marker inside the label. Read from the
        // DOM property or the ARIA attribute rather than from the markup, and read directly because
        // `@playwright/test` 1.66.1 - the version the lockfile resolves - has no `toBeRequired()`.
        expect(
          await isRequired(field),
          required ? `"${label}" does not report itself as required` : `"${label}" reports itself as required`
        ).toBe(required);

        // The counter is not in the name...
        await expect(page.getByRole("textbox", { name: /\d+\s*\/\s*\d+/ })).toHaveCount(0);

        // ...but it is still announced, as a description, which is where a count belongs.
        const describedBy = await field.getAttribute("aria-describedby");
        expect(describedBy, `"${label}" is not described by its counter`).toContain(countId);
        const counter = await page.locator(`#${countId}`).innerText();
        expect(counter).toMatch(/\d+\s*\/\s*\d+/);
      }
    });

    test(`the settings modal's description field is named by its label alone (${locale})`, async ({ page }) => {
      await signIn(page, locale);
      await page.goto(`/${locale}/dashboard`);
      await page.getByText(BRACKET_GROUP, { exact: false }).first().click();
      await page.waitForFunction(() => /\/dashboard\/groups\/[0-9a-f-]{36}/.test(window.location.pathname), undefined, {
        timeout: 45_000,
      });
      const settings = page.getByRole("button", { name: /group settings|إعدادات المجموعة/i }).first();
      await settings.waitFor({ timeout: 45_000 });
      await settings.click();

      const field = page.getByRole("textbox", { name: COPY[locale].description, exact: true });
      await expect(field, `the settings modal has no textbox named exactly "${COPY[locale].description}"`).toHaveCount(1);
      const describedBy = await field.getAttribute("aria-describedby");
      expect(describedBy).toContain("group-description-edit-count");
    });
  }
});

test.describe("#633 the over-length state is visible before Save", () => {
  for (const locale of ["ar", "en"] as const) {
    test(`the create form says it, and does not offer to submit (${locale})`, async ({ page }) => {
      await signIn(page, locale);
      await page.goto(`/${locale}/dashboard/groups/new`);
      const copy = COPY[locale];

      await page.getByRole("textbox", { name: copy.description, exact: true }).fill("x".repeat(600));

      // The sentence names the rule, in this locale, while the reader is still typing.
      await expect(page.locator("#group-description-toolong")).toContainText(copy.tooLong);
      const field = page.getByRole("textbox", { name: copy.description, exact: true });
      await expect(field).toHaveAttribute("aria-invalid", "true");
      await expect(page.locator('button[type="submit"]')).toBeDisabled();

      // Inside the bound again: the sentence goes, the field is valid, the button comes back.
      await field.fill("x".repeat(10));
      await expect(page.locator("#group-description-toolong")).toHaveCount(0);
      await expect(field).not.toHaveAttribute("aria-invalid", "true");
      await expect(page.locator('button[type="submit"]')).toBeEnabled();
    });

    test(`the settings modal says it, and does not offer to save (${locale})`, async ({ page }) => {
      await signIn(page, locale);
      await page.goto(`/${locale}/dashboard`);
      await page.getByText(BRACKET_GROUP, { exact: false }).first().click();
      await page.waitForFunction(() => /\/dashboard\/groups\/[0-9a-f-]{36}/.test(window.location.pathname), undefined, {
        timeout: 45_000,
      });
      const settings = page.getByRole("button", { name: /group settings|إعدادات المجموعة/i }).first();
      await settings.waitFor({ timeout: 45_000 });
      await settings.click();

      const field = page.getByRole("textbox", { name: COPY[locale].description, exact: true });
      await field.fill("x".repeat(600));
      await expect(page.locator("#group-description-edit-toolong")).toContainText(COPY[locale].tooLong);
      await expect(field).toHaveAttribute("aria-invalid", "true");
      // The description's own Save button: the next button after the sentence, in the same block.
      await expect(page.locator("#group-description-edit-toolong").locator("xpath=following-sibling::button[1]")).toBeDisabled();
    });
  }
});
