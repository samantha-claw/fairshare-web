// #158 part 1: the forgot-password screen has two visibility toggles, one for the new password and
// one for its confirmation, and both asked the catalog for the same pair of keys. A screen-reader
// user heard "Show password" twice with nothing saying which field each one controls. The sign-in
// and register screens already had distinct confirmation keys; this screen now has them too.
//
// A source-and-catalog test rather than a render: the toggles only exist in the recovery branch,
// which needs an authenticated recovery session. What can silently break here is a key that does
// not resolve, or a second toggle pointed back at the first field's keys, and both are visible in
// the file and the catalogs.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const PAGE = "app/[locale]/(auth)/forgot-password/page.tsx";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const catalog = (locale: string): Record<string, unknown> =>
  JSON.parse(read(`messages/${locale}.json`));

function messageAt(tree: unknown, path: string): string | undefined {
  let node: unknown = tree;
  for (const part of path.split(".")) {
    if (typeof node !== "object" || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string" ? node : undefined;
}

const page = read(PAGE);

describe("#158 the two forgot-password toggles announce different names", () => {
  it("points the confirmation toggle at the confirmation keys", () => {
    expect(page).toContain("t('auth.forgotPassword.showConfirmPassword')");
    expect(page).toContain("t('auth.forgotPassword.hideConfirmPassword')");
  });

  it("keeps the password toggle on the password keys", () => {
    expect(page).toContain("t('auth.forgotPassword.showPassword')");
    expect(page).toContain("t('auth.forgotPassword.hidePassword')");
  });

  it.each(["en", "ar"])("resolves all four keys in %s, and they say different things", (locale) => {
    const messages = catalog(locale);
    const keys = [
      "auth.forgotPassword.showPassword",
      "auth.forgotPassword.hidePassword",
      "auth.forgotPassword.showConfirmPassword",
      "auth.forgotPassword.hideConfirmPassword",
    ];

    const values = keys.map((key) => {
      const value = messageAt(messages, key);
      expect(typeof value, `${locale}: ${key} is missing`).toBe("string");
      expect(value!.trim().length, `${locale}: ${key} is empty`).toBeGreaterThan(0);
      return value!;
    });

    // The two "show" names must not be the same string, which was the defect.
    expect(values[0]).not.toBe(values[2]);
    expect(values[1]).not.toBe(values[3]);
  });

  it("keeps the confirmation wording in step with the register screen", () => {
    for (const locale of ["en", "ar"]) {
      const messages = catalog(locale);
      expect(messageAt(messages, "auth.forgotPassword.showConfirmPassword")).toBe(
        messageAt(messages, "auth.register.showConfirmPassword")
      );
      expect(messageAt(messages, "auth.forgotPassword.hideConfirmPassword")).toBe(
        messageAt(messages, "auth.register.hideConfirmPassword")
      );
    }
  });
});
