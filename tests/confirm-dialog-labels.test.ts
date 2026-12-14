import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// [UI] #142: a confirm dialog must show words, not key paths.
//
// The remove-friend dialog asked the `toasts` namespace for `friends.removeConfirmLabel` and
// `common.cancel`. Neither exists there, so next-intl rendered the paths verbatim on screen, and
// the fallback inside ConfirmDialog never ran because the caller had already passed a string.
// Four other dialogs passed hardcoded English labels instead, so in Arabic they stayed English.
//
// This test reads the call sites and the catalogs together: every key a dialog asks for must exist
// in both locales, and no dialog may pass a literal label or title.

const hookFiles = [
  "hooks/use-friends.ts",
  "hooks/group/use-group-expenses.ts",
  "hooks/group/use-group-members.ts",
  "hooks/group/use-group-settlements.ts",
];

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const catalog = (locale: string): unknown => JSON.parse(read(`messages/${locale}.json`));

function messageAt(tree: unknown, path: string): string | undefined {
  let node: unknown = tree;
  for (const part of path.split(".")) {
    if (typeof node !== "object" || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string" ? node : undefined;
}

describe("#142 confirm dialog labels", () => {
  const sources = hookFiles.map((file) => ({ file, text: read(file) }));
  // #150, second pass: the extractor has to be as wide as the thing it is guarding. Matching only
  // double-quoted plain paths meant a single-quoted `tc('...')` was never captured, so its key was
  // never checked for resolution, and it made the plain-path assertion below unfalsifiable — the
  // capture group could not contain a space or a quote. Any quote style now, and anything between
  // them, so a key with a space reaches the assertion and fails it.
  const requestedKeys = [
    ...new Set(
      sources.flatMap(({ text }) =>
        [...text.matchAll(/\btc\(\s*["'`]([^"'`]+)["'`]/g)].map((m) => m[1])
      )
    ),
  ];

  it("finds the keys the dialogs ask for", () => {
    expect(requestedKeys.length).toBeGreaterThanOrEqual(6);
  });

  it.each(["en", "ar"])("resolves every requested key in %s", (locale) => {
    const messages = catalog(locale);
    for (const key of requestedKeys) {
      const value = messageAt(messages, `confirm.${key}`);
      expect(typeof value, `${locale}: confirm.${key} is missing`).toBe("string");
      expect(value?.trim().length, `${locale}: confirm.${key} is empty`).toBeGreaterThan(0);
    }
  });

  it.each(["en", "ar"])("keeps the leave-group dialog's toasts keys resolvable in %s", (locale) => {
    // That dialog already used the right namespace; this keeps it from regressing alongside the rest.
    const messages = catalog(locale);
    for (const key of ["leaveConfirmTitle", "leaveConfirmConfirm", "leaveConfirmCancel"]) {
      expect(typeof messageAt(messages, `toasts.groupSettings.${key}`), `${locale}: toasts.groupSettings.${key}`).toBe("string");
    }
  });

  it("passes no literal confirm or cancel label", () => {
    for (const { file, text } of sources) {
      // #150: the first version only caught double quotes, so a single-quoted label slipped past.
      expect(text, `${file} passes a literal label`).not.toMatch(
        /\b(confirmLabel|cancelLabel):\s*["'`]/
      );
    }
  });

  it("asks only for keys that could resolve, with no whitespace in them", () => {
    // #150: a key with a space in it is never a catalog path, so it would render as text. This is a
    // real guard only because the extractor above can now produce such a key.
    for (const key of requestedKeys) {
      expect(key, `confirm.${key} is not a key`).toMatch(/^[A-Za-z0-9_.]+$/);
    }
  });

  it("passes no literal dialog title", () => {
    for (const { file, text } of sources) {
      expect(text, `${file} passes a literal title`).not.toMatch(/toast\.confirm\(\s*[`"]/);
    }
  });

  it("no longer asks the toasts namespace for keys that do not exist there", () => {
    const friends = read("hooks/use-friends.ts");
    expect(friends).not.toContain('t("friends.removeConfirmLabel")');
    expect(friends).not.toContain('t("common.cancel")');
  });
});
