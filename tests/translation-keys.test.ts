// @vitest-environment node
// #494: a key the code asks for and the catalogue does not have is invisible until someone reads the
// screen. The repo configures no `getMessageFallback`, so next-intl renders the key path itself: #480
// asked a `toasts`-scoped translator for top-level keys, #491 names the expense filters' clear-search
// button with a path, #492 puts a notification key under the wrong prefix. Each was found by a person
// noticing `expensesTab.clearSearch` on screen, not by anything that runs.
//
// So the assertion is the one thing that is checkable statically: every key asked for through a
// translator exists in both `messages/en.json` and `messages/ar.json`. It is not a check that the copy
// is right, or that the key is the right sentence for the place - only that the key the code asks for
// is a key the catalogue has. That is the boundary #484's shadow-token guard draws for colours.
//
// Two things are deliberately visible rather than silent:
//   - a key built from a runtime value cannot be resolved here and is reported as skipped, not passed;
//   - the two keys that are missing today are allowlisted with their issue number, and the allowlist
//     fails when an entry stops being needed, so fixing #491 or #492 cannot leave a stale pass behind.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  collectTranslationCalls,
  describeKey,
  missingKeys,
  type TranslationCall,
} from "./fixtures/translation-keys";

const root = fileURLToPath(new URL("..", import.meta.url));
const catalogues = Object.fromEntries(
  ["en", "ar"].map((locale) => [locale, JSON.parse(readFileSync(join(root, "messages", `${locale}.json`), "utf8"))])
);

function sourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) sourceFiles(path, found);
    else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) found.push(path);
  }
  return found;
}

// Every directory that can hold UI code. `tests/` is left out on purpose: a test reads catalogue
// values directly, so a `t()` binding there would be the thing under test, not a key the app asks for.
const sources = ["app", "components", "hooks", "lib", "providers", "i18n"]
  .flatMap((dir) => sourceFiles(dir))
  .map((path) => ({ path, text: readFileSync(join(root, path), "utf8") }));

const scan = collectTranslationCalls(sources);
const missing = missingKeys(catalogues, scan.calls);

// A key that is missing today, with the issue that owns the fix. Keyed by `file:namespace.key` rather
// than by line, so an unrelated edit above it does not move the entry and hide a new offender.
const KNOWN_MISSING: Record<string, string> = {
  "components/ui/expense-filters.tsx:expensesTab.clearSearch": "#491",
};

const allowlisted = (call: TranslationCall) => `${call.file}:${describeKey(call)}` in KNOWN_MISSING;

describe("#494 every translation key the code asks for exists in both catalogues", () => {
  it("resolves the keys it reads, rather than silently reading nothing", () => {
    // A reader that stopped understanding the tree would report no missing keys and pass every
    // assertion below. These floors are what make that a failure instead: 1,070 calls through 139
    // bindings at the commit this landed on, against 140 files.
    expect(sources.length).toBeGreaterThan(120);
    expect(scan.bindings).toBeGreaterThan(120);
    expect(scan.calls.length).toBeGreaterThan(1000);
  });

  it("has no missing key outside the allowlist", () => {
    const failures = missing
      .filter(({ call }) => !allowlisted(call))
      .map(({ call, missing: locales }) => `${call.file}:${call.line} ${describeKey(call)} (missing in ${locales.join(", ")})`);
    expect(failures).toEqual([]);
  });

  it("keeps the allowlist honest: an entry that is no longer missing is a failure", () => {
    const stillMissing = new Set(missing.map(({ call }) => `${call.file}:${describeKey(call)}`));
    const stale = Object.keys(KNOWN_MISSING).filter((entry) => !stillMissing.has(entry));
    // Delete the entry when the key is added. Leaving it behind would let the same key go missing
    // again without a red run.
    expect(stale).toEqual([]);
  });

  it("reports the keys it could not resolve instead of passing them", () => {
    // Not an assertion that there are none - there are 22 at this commit, built from values the code
    // computes. The count is pinned so a new dynamic key is a visible change rather than a quiet one,
    // and every entry is printed below so the hole has a size and a shape instead of a number.
    //
    // It was 20 before this file walked `lib/`: `lib/page-metadata.ts` binds
    // `await getTranslations({ locale, namespace: "meta" })` and calls `t(key)` with a parameter, so
    // it was outside the walk and invisible rather than listed.
    //
    // 22 -> 27 with #662's activity page, five computed keys, all of them maps rather than keys built
    // at runtime for the sake of it: `ACTION_LABELS`, `STEP_LABELS` and `TAG_LABELS` in
    // `activity-row.tsx` are literal catalogue keys indexed by an action or a category, `key as
    // "justNow"` is the relative-time helper handing its own key to `t`, and `filter.${option}` is the
    // four-segment strip. Every one of them is covered by `tests/activity-page.test.tsx`, which renders
    // the page and reads the sentences back, so the indirection is tested even though this scan cannot
    // resolve it - the same trade the #478 entry below records.
    //
    // 21 -> 22 with #478 part 1: `hooks/group/use-group-settings.ts` maps
    // `transfer_group_ownership`'s raised message to a `groupSettings` key
    // (`tSettings(transferRefusalKey(transferFailure.message))`). The key is computed on purpose -
    // the RPC raises five refusals on two SQLSTATEs, so the code cannot tell them apart and the
    // message has to - and `tests/group-transfer-refusals.test.tsx` pins all five plus the generic
    // fallback, so the indirection is tested even though this scan cannot resolve it.
    console.log(
      ["#494 keys not resolvable statically:"]
        .concat(scan.skipped.map(({ file, line, reason }) => `  ${file}:${line} ${reason}`))
        .join("\n")
    );
    expect(scan.skipped.length).toBe(27);
    expect(scan.skipped.every(({ reason }) => reason.length > 0)).toBe(true);
  });
});

describe("#494 the reader tells a translator from a name that only looks like one", () => {
  const read = (path: string, text: string) => collectTranslationCalls([{ path, text }]);

  it("takes the namespace from the binding and the key from the call", () => {
    const { calls } = read(
      "app/example.tsx",
      [
        'const t = useTranslations("groups");',
        'const a = t("sortBy");',
        'const b = t(`sortByActivity`);',
      ].join("\n")
    );
    expect(calls.map(({ namespace, key }) => `${namespace}.${key}`)).toEqual([
      "groups.sortBy",
      "groups.sortByActivity",
    ]);
  });

  it("reads a rich call, whose key is asked for just as plainly", () => {
    // #660: the catalogue carries `<expense>`/`<from>` tags now, so the feed asks for those sentences
    // through `t.rich`. A reader that only understood `t("...")` would stop covering them silently -
    // no red run, just a key nobody checks any more.
    const { calls } = read(
      "app/example.tsx",
      [
        'const t = useTranslations("groupActivity");',
        'const a = t.rich("expenseAddedNamed", { expense: (c) => c, name, amount });',
        'const b = t.markup("ownershipTransferred", { from: (c) => c, to: (c) => c });',
      ].join("\n")
    );
    expect(calls.map(({ namespace, key }) => `${namespace}.${key}`)).toEqual([
      "groupActivity.expenseAddedNamed",
      "groupActivity.ownershipTransferred",
    ]);
  });

  it("skips a translator handed in as a parameter, which belongs to another namespace", () => {
    // `all-expenses-modal` takes `t` typed as `expensesTab`'s translator; attributing its keys to the
    // file's own `allExpensesModal` binding invented four missing keys.
    const { calls, skipped } = read(
      "app/example.tsx",
      [
        'const t = useTranslations("allExpensesModal");',
        'function SplitBadge({ t }: { t: (key: string) => string }) {',
        '  return t("equal");',
        "}",
      ].join("\n")
    );
    expect(calls).toEqual([]);
    expect(skipped).toEqual([]);
  });

  it("reads the server form: the object namespace, through await", () => {
    // `lib/page-metadata.ts` binds `await getTranslations({ locale, namespace: "meta" })`. Read as the
    // root, a key that happens to exist at the root would pass while the one under `meta` was missing;
    // not read at all, the file is a hole in the walk.
    const { calls, skipped } = read(
      "lib/example.ts",
      [
        "export async function pageMetadata(locale: string, key: string) {",
        '  const t = await getTranslations({ locale, namespace: "meta" });',
        "  return t(key);",
        "}",
      ].join("\n")
    );
    expect(calls).toEqual([]);
    expect(skipped).toEqual([{ file: "lib/example.ts", line: 3, reason: "key" }]);
  });

  it("reads a root-namespace translator as the root, not as a missing one", () => {
    const { calls } = read("app/example.tsx", ['const t = useTranslations();', 'const a = t("toasts.saved");'].join("\n"));
    expect(calls.map(describeKey)).toEqual(["toasts.saved"]);
  });

  it("reports a key it cannot resolve statically, and keeps reading the rest of the file", () => {
    const { calls, skipped } = read(
      "app/example.tsx",
      [
        'const t = useTranslations("groups");',
        "const a = t(label);",
        'const b = t("sortBy");',
      ].join("\n")
    );
    expect(calls.map(describeKey)).toEqual(["groups.sortBy"]);
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toMatchObject({ file: "app/example.tsx", line: 2, reason: "label" });
  });

  it("does not attribute one component's calls to another component's binding", () => {
    const { calls } = read(
      "app/example.tsx",
      [
        'const t = useTranslations("groups");',
        "function A() { return t(\"sortBy\"); }",
        'function B({ t }: { t: (key: string) => string }) { return t("equal"); }',
        'function C() { const t = useTranslations("friends"); return t("sortByName"); }',
      ].join("\n")
    );
    expect(calls.map(({ namespace, key }) => `${namespace}.${key}`)).toEqual([
      "groups.sortBy",
      "friends.sortByName",
    ]);
  });
});
