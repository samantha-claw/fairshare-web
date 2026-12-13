import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  createGroupErrorLabel,
  GROUP_MEMBERS_FAILED,
  GROUP_CLEANUP_FAILED,
  GROUP_OUTCOME_UNCONFIRMED,
} from "@/lib/groups/create-group-error";

// #40 review: the two creation failures must not reach the screen as English sentences, and the
// mapping from code to sentence has to be pinned, not merely present.
//
// The create page prints `errors.general` as it comes, so a literal from the hook is English on /ar.
// The hook returns a code and the page asks lib/groups/create-group-error.ts for the sentence. These
// tests hold both halves of that seam: which message each code selects, and the pass-through that
// keeps provider messages from being swallowed.

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const page = read("app/[locale]/dashboard/groups/new/page.tsx");
const hook = read("hooks/use-create-group.ts");
const mapping = read("lib/groups/create-group-error.ts");
const catalog = (locale: string): unknown => JSON.parse(read(`messages/${locale}.json`));

const KEYS = [
  "groups.createMembersFailed",
  "groups.createCleanupFailed",
  "groups.createOutcomeUnconfirmed",
];

function messageAt(tree: unknown, path: string): string | undefined {
  let node: unknown = tree;
  for (const part of path.split(".")) {
    if (typeof node !== "object" || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string" ? node : undefined;
}

describe("#40 create-group error messages", () => {
  it("selects its own message for each code", () => {
    const translate = (key: string) => `T:${key}`;

    expect(createGroupErrorLabel(GROUP_MEMBERS_FAILED, translate)).toBe(
      "T:groups.createMembersFailed"
    );
    expect(createGroupErrorLabel(GROUP_CLEANUP_FAILED, translate)).toBe(
      "T:groups.createCleanupFailed"
    );
    expect(createGroupErrorLabel(GROUP_OUTCOME_UNCONFIRMED, translate)).toBe(
      "T:groups.createOutcomeUnconfirmed"
    );
  });

  it("keeps the three codes distinct, so none can stand in for another", () => {
    const codes = [GROUP_MEMBERS_FAILED, GROUP_CLEANUP_FAILED, GROUP_OUTCOME_UNCONFIRMED];
    expect(new Set(codes).size).toBe(3);
  });

  it("passes an unrecognised value through instead of swallowing it", () => {
    // The same slot carries provider messages from the group insert. An empty string here would
    // silently delete them from the screen.
    const translate = vi.fn((key: string) => `T:${key}`);
    const providerMessage = "Failed to create group. Please try again.";

    expect(createGroupErrorLabel(providerMessage, translate)).toBe(providerMessage);
    expect(translate).not.toHaveBeenCalled();
  });

  it("keeps the codes reachable from the hook", () => {
    expect(hook).toContain(
      "export { GROUP_MEMBERS_FAILED, GROUP_CLEANUP_FAILED, GROUP_OUTCOME_UNCONFIRMED };"
    );
  });

  it("asks for both catalog keys in the mapping", () => {
    for (const key of KEYS) {
      expect(mapping, `the mapping does not ask for ${key}`).toContain(key);
    }
  });

  it("renders the mapping's result on the error slot", () => {
    expect(page).toContain("createGroupErrorLabel(g.errors.general, t)");

    // The render expression itself, not just the call site: a local that shadows the result and gets
    // printed instead would pass a check on the call alone.
    const slot = page.match(
      /<p className="text-sm font-medium text-rose-700">\s*([\s\S]*?)\s*<\/p>/
    );
    expect(slot, "the error slot paragraph is missing").not.toBeNull();
    expect(slot![1].trim()).toBe("{generalError}");
  });

  it.each(["en", "ar"])("defines both messages in %s", (locale) => {
    const messages = catalog(locale);
    for (const key of KEYS) {
      const value = messageAt(messages, key);
      expect(typeof value, `${locale}: ${key} is missing`).toBe("string");
      expect((value as string).trim().length, `${locale}: ${key} is empty`).toBeGreaterThan(10);
    }
  });

  it.each(["en", "ar"])(
    "makes no claim about the group in the unconfirmed %s message",
    (locale) => {
      // The transport failure may have committed the write. Saying the group is empty, was deleted or
      // will not appear would assert something the code cannot establish.
      const value = messageAt(catalog(locale), "groups.createOutcomeUnconfirmed") as string;
      // "not created" is the claim that bit us first, in both languages.
      expect(value).not.toMatch(
        /empty|deleted|not appear|not created|فارغة|حُذف|حذف|لن تظهر|لم يتم إنشاء|لم تُنشأ|لم تنشأ/i
      );
      expect(value).toMatch(/confirm|التأكد/i);
      expect(value).toMatch(/check|تحقّق/i);
    }
  );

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
