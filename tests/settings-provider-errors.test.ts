// #203: the two provider-error toasts on the settings page were English templates wrapping a raw
// Supabase message, so an Arabic user read an English sentence inside an Arabic screen. The
// decision recorded in this PR: the provider's own wording is not shown on screen — the app shows a
// sentence it owns, and the raw message goes to the console for whoever debugs it, which is the
// pattern #194 and #195 already use for profile and username errors.
//
// A source-and-catalog test: the failure path needs a live auth session to reach in a render test,
// and what can regress here is a key that does not resolve or a template that interpolates the
// provider message back into the toast.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const PAGE = "app/[locale]/dashboard/settings/page.tsx";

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

describe("#203 the settings provider-error toasts", () => {
  it("never puts a provider message on screen", () => {
    // The old shape was toast.error(`Email update failed: ${error.message}`).
    expect(page).not.toMatch(/toast\.error\(\s*`[^`]*\$\{error\.message\}/);
    expect(page).not.toContain("update failed: ${");
  });

  it("asks the catalog for both failure sentences", () => {
    expect(page).toContain('tToast("emailUpdateFailed")');
    expect(page).toContain('tToast("passwordUpdateFailed")');
  });

  it("keeps the provider message for whoever debugs it", () => {
    expect(page).toContain('console.error("Email update failed:", error)');
    expect(page).toContain('console.error("Password update failed:", error)');
  });

  it.each(["en", "ar"])("resolves both sentences in %s, and they say something", (locale) => {
    const messages = catalog(locale);
    for (const key of ["toasts.settings.emailUpdateFailed", "toasts.settings.passwordUpdateFailed"]) {
      const value = messageAt(messages, key);
      expect(typeof value, `${locale}: ${key} is missing`).toBe("string");
      expect(value!.trim().length, `${locale}: ${key} is empty`).toBeGreaterThan(10);
    }
  });

  it("does not carry a placeholder that would demand the provider message", () => {
    // If these ever gain a {message} placeholder, the raw provider text is back on screen by the
    // side door, which is the decision this issue settled.
    for (const locale of ["en", "ar"]) {
      const messages = catalog(locale);
      for (const key of [
        "toasts.settings.emailUpdateFailed",
        "toasts.settings.passwordUpdateFailed",
      ]) {
        expect(messageAt(messages, key), `${locale}: ${key} takes a placeholder`).not.toMatch(
          /\{[a-zA-Z]+\}/
        );
      }
    }
  });
});
