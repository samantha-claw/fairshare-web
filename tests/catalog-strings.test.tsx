// @vitest-environment node
// #183 — ten user-facing strings never reached the catalogs, so an Arabic screen showed English.
// These pin that the three surfaces now read from the catalogs, that no English literal is left in
// the settings handlers, and that both languages carry every key they need.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const en = () => JSON.parse(read("messages/en.json"));
const ar = () => JSON.parse(read("messages/ar.json"));

const SETTINGS = "app/[locale]/dashboard/settings/page.tsx";
const EXPENSES_TAB = "app/[locale]/dashboard/groups/[id]/_components/expenses-tab.tsx";
const HERO = "components/landing/hero-section.tsx";

describe("#183 strings that never reached the catalogs", () => {
  it("takes every settings toast from the catalog", () => {
    const source = read(SETTINGS);

    for (const literal of [
      "Email required. Please enter a new email address.",
      "That is already your current email address.",
      "Invalid email. Please enter a valid email address.",
      "Confirmation sent. Check your old and new email inboxes to confirm the change.",
      "Password must be at least 8 characters long.",
      "Passwords do not match.",
      "Password updated successfully.",
      "Unexpected error. Please try again.",
    ]) {
      expect(source).not.toContain(literal);
    }

    // Eleven call sites: ten distinct sentences, with "Unexpected error." used twice.
    expect(source.match(/toast\.(error|success)\(tToast\(/g)).toHaveLength(11);
    expect(source).toContain('useTranslations("toasts.settings")');
  });

  it("takes the expenses tab label and the landing logo's accessible name from the catalogs", () => {
    expect(read(EXPENSES_TAB)).not.toContain(">Split by<");
    expect(read(EXPENSES_TAB)).toContain('t("splitBy")');

    expect(read(HERO)).not.toContain('aria-label="home"');
    expect(read(HERO)).toContain('tLanding("nav.home")');
  });

  it("has every key in both languages, and the Arabic is not a copy of the English", () => {
    const english = en();
    const arabic = ar();

    const keys = Object.keys(english.toasts.settings);
    expect(keys).toHaveLength(10);
    expect(Object.keys(arabic.toasts.settings)).toEqual(keys);

    for (const key of keys) {
      expect(arabic.toasts.settings[key]).not.toBe(english.toasts.settings[key]);
      expect(arabic.toasts.settings[key]).toMatch(/[\u0600-\u06FF]/);
    }

    expect(arabic.expensesTab.splitBy).not.toBe(english.expensesTab.splitBy);
    expect(arabic.landing.nav.home).not.toBe(english.landing.nav.home);
  });

  it("settles the two provider-message toasts the way #203 decided", () => {
    // #183 left these alone on purpose: they interpolated a Supabase message, so translating the
    // frame while the message stayed English was only half a fix, and whether to show provider text
    // at all was a separate decision. #203 took that decision: the screen shows a sentence the app
    // owns and the provider message goes to the console.
    const source = read(SETTINGS);
    expect(source).not.toContain("update failed: ${error.message}");
    expect(source).toContain('tToast("emailUpdateFailed")');
    expect(source).toContain('tToast("passwordUpdateFailed")');
    expect(source).toContain('console.error("Email update failed:", error)');
    expect(source).toContain('console.error("Password update failed:", error)');
  });
});
