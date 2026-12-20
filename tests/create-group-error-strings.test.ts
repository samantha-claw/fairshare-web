import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  createGroupErrorLabel,
  GROUP_CREATE_FAILED,
  GROUP_MEMBER_ACCOUNT_DELETED,
  GROUP_OUTCOME_UNCONFIRMED,
} from "@/lib/groups/create-group-error";

// #40 review: creation failures must not reach the screen as English sentences, and the mapping from
// code to sentence has to be pinned, not merely present.
//
// The create page prints `errors.general` as it comes, so a literal from the hook is English on /ar.
// The hook returns a code and the page asks lib/groups/create-group-error.ts for the sentence. These
// tests hold both halves of that seam: which message each code selects, the pass-through that keeps an
// unrecognised value from being swallowed, and the retirement of the two codes #41 made unreachable.

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const page = read("app/[locale]/dashboard/groups/new/page.tsx");
const hook = read("hooks/use-create-group.ts");
const mapping = read("lib/groups/create-group-error.ts");
const catalog = (locale: string): unknown => JSON.parse(read(`messages/${locale}.json`));

const KEYS = [
  "groups.createFailed",
  "groups.createMemberDeletedAccount",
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

    expect(createGroupErrorLabel(GROUP_CREATE_FAILED, translate)).toBe("T:groups.createFailed");
    expect(createGroupErrorLabel(GROUP_MEMBER_ACCOUNT_DELETED, translate)).toBe(
      "T:groups.createMemberDeletedAccount"
    );
    expect(createGroupErrorLabel(GROUP_OUTCOME_UNCONFIRMED, translate)).toBe(
      "T:groups.createOutcomeUnconfirmed"
    );
  });

  it("keeps the three codes distinct, so none can stand in for another", () => {
    const codes = [GROUP_CREATE_FAILED, GROUP_MEMBER_ACCOUNT_DELETED, GROUP_OUTCOME_UNCONFIRMED];
    expect(new Set(codes).size).toBe(3);
  });

  it("passes an unrecognised value through instead of swallowing it", () => {
    const translate = vi.fn((key: string) => `T:${key}`);
    const providerMessage = "Failed to create group. Please try again.";

    expect(createGroupErrorLabel(providerMessage, translate)).toBe(providerMessage);
    expect(translate).not.toHaveBeenCalled();
  });

  it("keeps the codes reachable from the hook", () => {
    expect(hook).toContain(
      "export { GROUP_CREATE_FAILED, GROUP_MEMBER_ACCOUNT_DELETED, GROUP_OUTCOME_UNCONFIRMED };"
    );
  });

  it("retires the two codes #41 made unreachable, in the code and in both catalogs", () => {
    // The two-write creation could fail after the group row landed, and a cleanup delete could then
    // fail to remove it. `create_group` is one transaction, so neither state exists; leaving the codes
    // behind would keep two sentences describing an impossible failure.
    for (const retired of ["GROUP_MEMBERS_FAILED", "GROUP_CLEANUP_FAILED"]) {
      expect(mapping, `${retired} is still declared`).not.toContain(retired);
      expect(hook, `${retired} is still imported`).not.toContain(retired);
    }
    for (const locale of ["en", "ar"]) {
      expect(messageAt(catalog(locale), "groups.createMembersFailed")).toBeUndefined();
      expect(messageAt(catalog(locale), "groups.createCleanupFailed")).toBeUndefined();
    }
  });

  it("asks for every catalog key in the mapping", () => {
    for (const key of KEYS) {
      expect(mapping, `the mapping does not ask for ${key}`).toContain(key);
    }
  });

  it("renders the mapping's result on the error slot", () => {
    expect(page).toContain("createGroupErrorLabel(g.errors.general, t)");

    const slot = page.match(
      /<p role="alert" className="text-sm font-medium text-text-danger">\s*([\s\S]*?)\s*<\/p>/
    );
    expect(slot, "the error slot paragraph is missing").not.toBeNull();
    expect(slot![1].trim()).toBe("{generalError}");
  });

  it.each(["en", "ar"])("defines every message in %s", (locale) => {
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
      expect(value).not.toMatch(
        /empty|deleted|not appear|not created|فارغة|حُذف|حذف|لن تظهر|لم يتم إنشاء|لم تُنشأ|لم تنشأ/i
      );
      expect(value).toMatch(/confirm|التأكد/i);
      expect(value).toMatch(/check|تحقّق/i);
    }
  );

  it.each(["en", "ar"])("says the group was not created when the server answered in %s", (locale) => {
    // This one may claim the outcome: a raised guard rolls the transaction back, so the database's
    // answer is proof nothing was written.
    const value = messageAt(catalog(locale), "groups.createFailed") as string;
    expect(value).toMatch(/not created|لم يتم إنشاء|لم تُنشأ/i);
  });

  it.each(["en", "ar"])("keeps the id and the jargon out of the %s messages", (locale) => {
    const messages = catalog(locale);
    for (const key of KEYS) {
      const value = messageAt(messages, key) as string;
      expect(value, `${locale}: ${key} leaks an id`).not.toMatch(/group id|\$\{|[0-9a-f]{8}-/i);
      expect(value, `${locale}: ${key} uses jargon`).not.toMatch(/\bmembers?\b/i);
    }
  });
});
