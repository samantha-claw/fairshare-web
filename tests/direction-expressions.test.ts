// @vitest-environment node
// #513: #505 made `directionFor(locale)` in `lib/direction.ts` the one place where a locale becomes a
// direction, and both the document's `dir` and the Radix provider go through it. A hand-written
// `locale === "ar" ? "rtl" : "ltr"` elsewhere agrees with it today and drifts the first time one side
// changes - which is #503's defect: the provider and the document were decided separately, and the
// Selects laid out LTR inside an RTL page.
//
// The rule is narrow on purpose. It fails on a conditional whose two branches are the literals `"rtl"`
// and `"ltr"`, and on nothing else: a `locale === "ar"` comparison is usually a locale choice in this
// tree (`ar-SA`/`en-US` dates, `ar-EG` numbers, which legal copy to render), and sweeping those into
// `directionFor` would be a bug dressed as a tidy-up. `lib/` is not read at all, because
// `directionFor`'s own body legitimately contains the pair.
//
// What it is not: a render check. It proves the direction decision has one source; it does not prove a
// screen mirrors. That is #501's capture work and the page test beside this one.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  expressionKey,
  scanDirectionExpressions,
  type DirectionExpression,
  type Source,
} from "./fixtures/direction-expressions";

const root = fileURLToPath(new URL("..", import.meta.url));

function sourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) sourceFiles(path, found);
    else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) found.push(path);
  }
  return found;
}

// Every directory that can hold a component, a hook or a provider deciding a direction. `lib/` is
// deliberately absent: `lib/direction.ts` is the definition this rule points at.
const SCAN_DIRS = ["app", "components", "hooks", "providers"];
const filesByDir = new Map(SCAN_DIRS.map((dir) => [dir, sourceFiles(dir)]));
const sources: Source[] = [...filesByDir.values()]
  .flat()
  .map((path) => ({ path, text: readFileSync(join(root, path), "utf8") }));

const hits = scanDirectionExpressions(sources);

// A direction decision that is still correct today and cannot be fixed in the same change. Keyed
// `file:line` rather than by expression text, so the entry points at the place a reader can open.
// It is a ratchet: an entry that stops matching fails, so it cannot outlive its reason.
const KNOWN_DIRECTION_EXPRESSIONS: Record<string, string> = {
  // #659: a decision about the text, not about the locale. `hasStrongRtl(text)` asks whether the name
  // contains a strong RTL character anywhere, and the run's direction follows the name rather than the
  // page - so `directionFor(locale)` is the wrong tool here by design, not by oversight. The pair is
  // the same two literals `directionFor` returns, which is why the reader sees it as one of its own.
  "app/[locale]/dashboard/groups/[id]/_components/truncated-run.tsx:139":
    "#659: the run's direction comes from the text, not the locale",
};

const allowlisted = (hit: DirectionExpression) => expressionKey(hit) in KNOWN_DIRECTION_EXPRESSIONS;

describe("#513 every direction decision goes through directionFor", () => {
  // A guard that reads nothing passes for the same reason a clean tree does, and from the outside the
  // two are indistinguishable. The file filter was narrowed in a review probe to demonstrate the hole,
  // and the suite stayed green because nothing asserted that the scan had read any file - so this
  // asserts per directory rather than in total: one directory silently dropping out is the same
  // blindness as all four, and it is what happens the next time someone edits SCAN_DIRS.
  it("reads every directory in the scan set, so a green run is not a scan of nothing", () => {
    const silent = SCAN_DIRS.filter((dir) => (filesByDir.get(dir) ?? []).length === 0);
    expect(
      silent,
      `these directories are in the scan set but contributed no file, so nothing in them is being ` +
        `read and a green run says nothing about them: ${silent.join(", ")}`
    ).toEqual([]);
  });


  it("has no hand-written rtl/ltr conditional outside the allowlist", () => {
    const unexpected = hits.filter((hit) => !allowlisted(hit));
    expect(
      unexpected,
      `these conditionals answer with "rtl" and "ltr" by hand, which is a second source of truth ` +
        `next to directionFor(locale) in lib/direction.ts. Import it instead:\n` +
        unexpected.map((hit) => `${hit.file}:${hit.line} ${hit.text}`).join("\n")
    ).toEqual([]);
  });

  it("keeps the allowlist honest: every entry is still needed, and says why", () => {
    const present = new Set(hits.map(expressionKey));
    const stale = Object.keys(KNOWN_DIRECTION_EXPRESSIONS).filter((key) => !present.has(key));
    expect(
      stale,
      `these allowlist entries no longer match a hand-written direction, so the entry is stale - ` +
        `delete it in the same change that fixed it:\n${stale.join("\n")}`
    ).toEqual([]);

    const unexplained = Object.entries(KNOWN_DIRECTION_EXPRESSIONS).filter(
      ([, reason]) => reason.trim().length < 20 || !/#\d+/.test(reason)
    );
    expect(
      unexplained,
      `every allowlist entry needs a reason and the issue that owns it:\n${unexplained
        .map(([key, reason]) => `${key} -> ${JSON.stringify(reason)}`)
        .join("\n")}`
    ).toEqual([]);
  });
});

// The rule has to bite on the shape it names and stay quiet on the shapes it must not touch. A scan
// that matches nothing looks exactly like a narrow rule, so both directions are pinned here.
describe("#513 the reader matches the direction pair, not the locale comparison", () => {
  const scan = (path: string, text: string) => scanDirectionExpressions([{ path, text }]);

  it("matches the shape #498 fixed - a dir prop decided by hand", () => {
    const found = scan(
      "app/[locale]/dashboard/groups/[id]/page.tsx",
      `export const A = ({ locale }: { locale: string }) => (
        <Tabs dir={locale === "ar" ? "rtl" : "ltr"} />
      );`
    );
    expect(found.map((hit) => hit.line)).toEqual([2]);
    expect(found[0].text).toBe('locale === "ar" ? "rtl" : "ltr"');
  });

  it("matches a hand-written direction bound to a name, in either order", () => {
    const found = scan(
      "components/probe.tsx",
      `const a = isRtl ? "ltr" : "rtl";\nconst b = isRtl ? "rtl" : "ltr";\n`
    );
    expect(found.map((hit) => hit.line)).toEqual([1, 2]);
  });

  it("does not match a locale choice", () => {
    const found = scan(
      "components/probe.tsx",
      `const a = locale === "ar" ? "ar-SA" : "en-US";\n` +
        `const b = locale === "ar" ? "ar-EG" : locale;\n` +
        `const c = locale === "ar" ? "ar" : "en";\n`
    );
    expect(found).toEqual([]);
  });

  it("does not match the call it wants, or a direction chosen by another name", () => {
    const found = scan(
      "components/probe.tsx",
      `const a = directionFor(locale);\nconst b = isRtl ? "rtl" : "auto";\nconst c = "rtl";\n`
    );
    expect(found).toEqual([]);
  });

  it("reports the line and the expression as written", () => {
    const found = scan("components/probe.tsx", `const ok = 1;\nconst d = x ? "rtl" : "ltr";\n`);
    expect(found).toHaveLength(1);
    expect(found[0].line).toBe(2);
    expect(found[0].file).toBe("components/probe.tsx");
  });
});
