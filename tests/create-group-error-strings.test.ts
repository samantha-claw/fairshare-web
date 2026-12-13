import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// #40 review: the two creation failures must not reach the screen as English sentences.
//
// The create page prints `errors.general` as it comes, so a literal from the hook is English on /ar.
// The hook therefore returns codes and the page translates them, the same way USERNAME_TAKEN is
// translated by the profile edit page. This test reads the page and both catalogs together: if the
// mapping or a message goes missing, the raw code would be printed instead of a sentence.

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const page = read("app/[locale]/dashboard/groups/new/page.tsx");
const hook = read("hooks/use-create-group.ts");
const catalog = (locale: string): unknown => JSON.parse(read(`messages/${locale}.json`));

const KEYS = ["groups.createMembersFailed", "groups.createCleanupFailed"];
const CODES = ["GROUP_MEMBERS_FAILED", "GROUP_CLEANUP_FAILED"];

function messageAt(tree: unknown, path: string): string | undefined {
  let node: unknown = tree;
  for (const part of path.split(".")) {
    if (typeof node !== "object" || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string" ? node : undefined;
}

describe("#40 create-group error messages", () => {
  it("exports both codes from the hook", () => {
    for (const code of CODES) {
      expect(hook, `${code} is not exported`).toMatch(
        new RegExp(`export const ${code} = "[a-z-]+";`)
      );
    }
  });

  it("asks the page to translate both codes", () => {
    for (const code of CODES) {
      expect(page, `the page does not use ${code}`).toContain(code);
    }
    for (const key of KEYS) {
      expect(page, `the page does not ask for ${key}`).toContain(key);
    }
  });

  it.each(["en", "ar"])("defines both messages in %s", (locale) => {
    const messages = catalog(locale);
    for (const key of KEYS) {
      const value = messageAt(messages, key);
      expect(typeof value, `${locale}: ${key} is missing`).toBe("string");
      expect((value as string).trim().length, `${locale}: ${key} is empty`).toBeGreaterThan(10);
    }
  });

  it.each(["en", "ar"])("keeps the id and the jargon out of the %s messages", (locale) => {
    const messages = catalog(locale);
    for (const key of KEYS) {
      const value = messageAt(messages, key) as string;
      // The group id belongs in the log: no user-facing flow consumes it.
      expect(value, `${locale}: ${key} leaks an id`).not.toMatch(/group id|\$\{|[0-9a-f]{8}-/i);
      expect(value, `${locale}: ${key} uses jargon`).not.toMatch(/\bmembers?\b/i);
    }
  });
});
