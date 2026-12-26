// @vitest-environment node
// A handle is left-to-right inside a right-to-left page. "@etuw" in an RTL paragraph renders as
// "etuw@", because the "@" is neutral and takes the paragraph's direction, so it lands on the far side
// of the Latin run. It looked right in English and wrong in Arabic on the same component.
//
// Eight sites were known; a sweep for the class found four more, including the profile header, which
// rendered "7play_519 @". This test is the sweep, so the next "@handle" cannot land without one.
import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { tmpdir } from "node:os";

const ROOT = process.cwd();
const SCAN = ["app", "components"];

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      if (entry === "node_modules" || entry === ".next") continue;
      out.push(...tsxFiles(path));
    } else if (entry.endsWith(".tsx")) {
      out.push(path);
    }
  }
  return out;
}

/**
 * The source with its comments blanked, newlines kept so every line number still matches the file.
 *
 * #626 review: these scans read source text and the tag walker parses it, so a commented-out tag
 * corrupts the stack in both directions - an opening tag inside a block comment opens an element that
 * never closes, and a `// <span>` closes one that was never opened. Each produced a verdict about a
 * tag the file does not have. Strings and template literals are stepped over rather than blanked,
 * because `"https://"` is not a comment and `{"<div>"}` is not a tag.
 */
function stripComments(source: string): string {
  const out = source.split("");
  const blank = (at: number) => {
    if (out[at] !== "\n") out[at] = " ";
  };
  const frames: { code: boolean; depth: number }[] = [{ code: true, depth: 0 }];
  let i = 0;
  while (i < source.length) {
    const frame = frames[frames.length - 1];
    const char = source[i];
    if (frame.code) {
      if (char === "/" && source[i + 1] === "/") {
        while (i < source.length && source[i] !== "\n") blank(i++);
        continue;
      }
      if (char === "/" && source[i + 1] === "*") {
        blank(i++);
        blank(i++);
        while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) blank(i++);
        if (i < source.length) {
          blank(i++);
          blank(i++);
        }
        continue;
      }
      if (char === '"' || char === "'") {
        const quote = char;
        i++;
        while (i < source.length && source[i] !== quote) {
          if (source[i] === "\\") i++;
          i++;
        }
        i++;
        continue;
      }
      if (char === "`") {
        frames.push({ code: false, depth: 0 });
        i++;
        continue;
      }
      if (char === "{") frame.depth++;
      if (char === "}") {
        if (frame.depth === 0 && frames.length > 1) {
          frames.pop();
          i++;
          continue;
        }
        frame.depth--;
      }
      i++;
      continue;
    }
    if (char === "\\") {
      i += 2;
      continue;
    }
    if (char === "`") {
      frames.pop();
      i++;
      continue;
    }
    if (char === "$" && source[i + 1] === "{") {
      frames.push({ code: true, depth: 0 });
      i += 2;
      continue;
    }
    i++;
  }
  return out.join("");
}

/** Lines that render a handle, and are not a comment. */
function handleLines(source: string): { line: number; text: string }[] {
  const found: { line: number; text: string }[] = [];
  stripComments(source).split("\n").forEach((text, index) => {
    const trimmed = text.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("*")) return;
    if (!trimmed.includes("@{")) return;
    found.push({ line: index + 1, text: trimmed });
  });
  return found;
}

/** A bare handle expression: `{username}`, `{profile.username}`, `{user.handle}`. Not `{t("usernameLabel")}`. */
const HANDLE_EXPRESSION = /\{\s*(?:[A-Za-z_$][\w$]*\.)*(?:username|handle)\s*\}/;

type IconSite = { iconLine: number; containerStart: number; containerText: string; handleLine: number };

/**
 * The other shape of the same handle: an `@` icon whose next sibling is the handle itself.
 *
 * #401: the profile header and the friends search list rendered `<AtSign />` beside `{username}`.
 * No `@` character appears in either source, so the scan above passed on both while an Arabic page
 * read `7play_519 @`. The rule here is the one that tells the two kinds apart: an icon whose next
 * sibling renders a handle expression is a handle prefix; an icon in its own block is decoration.
 *
 * A source scan cannot resolve JSX, so this reads the nearest line above the icon that carries
 * `flex` as the row, and looks up to four lines below the icon for the handle expression. That
 * covers every site in the app today, including the four decorative ones it must not flag (their
 * next siblings are a label call, an `<input>`, a closing wrapper, and a `t()` call). A site whose
 * expression sits further away would slip past this net; the DOM test in
 * `tests/rtl-at-sign-order.test.tsx` is what actually asserts the direction and the order.
 */
function iconHandleSites(source: string): IconSite[] {
  const lines = stripComments(source).split("\n");
  const sites: IconSite[] = [];
  lines.forEach((text, index) => {
    if (!text.includes("<AtSign")) return;
    let containerStart = -1;
    for (let back = index - 1; back >= 0 && back >= index - 8; back--) {
      if (lines[back].includes("flex")) {
        containerStart = back;
        break;
      }
    }
    if (containerStart === -1) return;
    let handleLine = -1;
    for (let ahead = index + 1; ahead <= index + 4 && ahead < lines.length; ahead++) {
      if (HANDLE_EXPRESSION.test(lines[ahead])) {
        handleLine = ahead;
        break;
      }
    }
    if (handleLine === -1) return;
    sites.push({
      iconLine: index + 1,
      containerStart,
      containerText: lines[containerStart].trim(),
      handleLine: handleLine + 1,
    });
  });
  return sites;
}

function iconSitesAcrossApp() {
  return SCAN.flatMap((dir) => tsxFiles(join(ROOT, dir))).flatMap((file) => {
    const source = readFileSync(file, "utf8");
    return iconHandleSites(source).map((site) => ({ file, path: relative(ROOT, file), site }));
  });
}

describe("every icon-based @handle sits in a row that is dir=ltr", () => {
  it("finds the icon-based sites at all, so a passing run is not a passing scan of nothing", () => {
    expect(iconSitesAcrossApp().length).toBeGreaterThanOrEqual(2);
  });

  it("puts dir=ltr on the row that holds the icon and the handle", () => {
    const offenders = iconSitesAcrossApp()
      .filter(({ file, site }) => {
        const lines = readFileSync(file, "utf8").split("\n");
        // The row's opening tag, from the line that carries `flex` down to the line before the icon.
        const opening = lines.slice(site.containerStart, site.iconLine - 1).join("\n");
        return !LTR_ATTR.test(opening);
      })
      .map(({ path, site }) => `${path}:${site.iconLine} ${site.containerText.slice(0, 80)}`);
    expect(offenders).toEqual([]);
  });
});

describe("every rendered @handle is wrapped in bdi dir=ltr", () => {
  it("finds the sites at all, so a passing run is not a passing scan of nothing", () => {
    const sites = SCAN.flatMap((dir) => tsxFiles(join(ROOT, dir))).flatMap((file) =>
      handleLines(readFileSync(file, "utf8")).map((l) => `${relative(ROOT, file)}:${l.line}`)
    );
    expect(sites.length).toBeGreaterThanOrEqual(10);
  });

  it("wraps each one", () => {
    const offenders = SCAN.flatMap((dir) => tsxFiles(join(ROOT, dir))).flatMap((file) =>
      handleLines(readFileSync(file, "utf8"))
        .filter((l) => !l.text.includes('<bdi dir="ltr">'))
        .map((l) => `${relative(ROOT, file)}:${l.line} ${l.text.slice(0, 80)}`)
    );
    expect(offenders).toEqual([]);
  });
});

// ── Shape 2: a handle inside a translated sentence, in the catalogue ────────────────────────────
// #497: the member-removal confirm read "إزالة 33 (etuw@) ..." in Arabic because the `@` lived in
// the catalogue string, where the .tsx scan above cannot see it. A catalogue value is a sentence in
// one direction, so the isolation has to be inside the value: U+2066 before the `@`, U+2069 after
// the placeholder. Only the RTL catalogues are checked - an LTR sentence has no neutral-resolution
// problem, and wrapping handles there would put invisible characters in text that does not need them.
const RTL_CATALOGUES = ["messages/ar.json"];
const HANDLE_IN_SENTENCE = /@\{[^{}]+\}/;
const ISOLATED_HANDLE = /\u2066@\{[^{}]+\}\u2069/;

function catalogueStrings(locale: string): { path: string; value: string }[] {
  const out: { path: string; value: string }[] = [];
  const walk = (node: unknown, path: string) => {
    if (typeof node === "string") {
      out.push({ path, value: node });
      return;
    }
    if (node && typeof node === "object") {
      for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
        walk(value, path ? `${path}.${key}` : key);
      }
    }
  };
  walk(JSON.parse(readFileSync(join(ROOT, locale), "utf8")), "");
  return out;
}

function catalogueHandleSites() {
  return RTL_CATALOGUES.flatMap((locale) =>
    catalogueStrings(locale)
      .filter((entry) => HANDLE_IN_SENTENCE.test(entry.value))
      .map((entry) => ({ locale, ...entry }))
  );
}

describe("every @handle in an RTL catalogue sentence is isolated", () => {
  it("finds the sites at all, so a passing run is not a passing scan of nothing", () => {
    expect(catalogueHandleSites().length).toBeGreaterThanOrEqual(5);
  });

  it("wraps the @ and the placeholder together in one isolate", () => {
    const offenders = catalogueHandleSites()
      .filter(({ value }) => !ISOLATED_HANDLE.test(value))
      .map(({ locale, path, value }) => `${locale} ${path} = ${value.slice(0, 60)}`);
    expect(offenders).toEqual([]);
  });

  it("flags the shape it was written for", () => {
    // The string the deployment rendered, and the same string with the isolate in place.
    expect(ISOLATED_HANDLE.test("إزالة {name} (@{handle}) من المجموعة؟")).toBe(false);
    expect(ISOLATED_HANDLE.test("إزالة {name} (\u2066@{handle}\u2069) من المجموعة؟")).toBe(true);
    // An isolate around the placeholder but outside the @ would still let the @ float: not enough.
    expect(ISOLATED_HANDLE.test("إزالة {name} (@\u2066{handle}\u2069) من المجموعة؟")).toBe(false);
  });
});

// ── Shape 3: a handle interpolated into a translated sentence, from source ──────────────────────
// The friend-removal confirm builds its handle at the call site and passes it into a sentence:
// `t("friends.removeConfirmTitle", { name: `@${username}` })`. Nothing in that line is JSX, so no
// element can isolate it, and `@{` does not appear, so the scan above does not see it either. The
// rule is the same one: the run has to be isolated where it is interpolated.
// #594: `contexts/` was outside every shape that uses this list. It holds `user-context.tsx`, a
// render file, and it carries no handle today - checked rather than assumed, which is the
// difference between "we looked and there is nothing" and "we forgot".
const SENTENCE_DIRS = ["app", "components", "contexts", "hooks", "providers", "lib", "i18n"];
const TEMPLATE_HANDLE = /@\$\{[^}]*\}/;
const TRANSLATOR_CALL = /\btc?\s*\(/;
const ISOLATED_TEMPLATE = /(?:\u2066|\\u2066)@\$\{[^}]*\}(?:\u2069|\\u2069)/;

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (path: string) => {
    for (const entry of readdirSync(path)) {
      const full = join(path, entry);
      if (statSync(full).isDirectory()) {
        if (entry === "node_modules" || entry === ".next") continue;
        walk(full);
      } else if (entry.endsWith(".ts") || entry.endsWith(".tsx")) {
        out.push(full);
      }
    }
  };
  walk(dir);
  return out;
}

function sentenceHandleLines() {
  return SENTENCE_DIRS.flatMap((dir) => sourceFiles(join(ROOT, dir))).flatMap((file) =>
    stripComments(readFileSync(file, "utf8"))
      .split("\n")
      .flatMap((text, index) => {
        const trimmed = text.trim();
        if (trimmed.startsWith("//") || trimmed.startsWith("*")) return [];
        if (!TEMPLATE_HANDLE.test(trimmed) || !TRANSLATOR_CALL.test(trimmed)) return [];
        return [{ path: relative(ROOT, file), line: index + 1, text: trimmed }];
      })
  );
}

describe("a handle interpolated into a translated sentence is isolated in source", () => {
  it("finds the sites at all, so a passing run is not a passing scan of nothing", () => {
    expect(sentenceHandleLines().length).toBeGreaterThanOrEqual(1);
  });

  it("isolates each one", () => {
    const offenders = sentenceHandleLines()
      .filter((site) => !ISOLATED_TEMPLATE.test(site.text))
      .map((site) => `${site.path}:${site.line} ${site.text.slice(0, 90)}`);
    expect(offenders).toEqual([]);
  });

  it("flags the shape it was written for", () => {
    expect(ISOLATED_TEMPLATE.test('t("x", { name: `@${u}` })')).toBe(false);
    expect(ISOLATED_TEMPLATE.test('t("x", { name: `\\u2066@${u}\\u2069` })')).toBe(true);
  });
});

// ── Shape 4: a handle bound to a name, then passed into a translated sentence ───────────────────
// #515: shape 3 only sees a template literal written on the same line as the translator call. A
// handle built once and passed in by name - `const handle = `@${u}`; t("x", { name: handle })` - is
// the same defect and was invisible to every rule above. The isolation still belongs where the
// handle is built, so this rule follows the name to the call rather than guessing at the call.
//
// Narrowness is the point, and the tree proves why: `friend-card.tsx` binds `const handle =
// `@${friend.friend_username}`` and renders it inside `<bdi dir="ltr">`, which needs no isolate.
// So the rule fires on a translator call that uses the name, never on the template alone.
//
// The `@` must start the run or follow whitespace, a quote, a backtick or an open paren. That is
// what keeps an email address - `${local}@${domain}` - out of it: the character before that `@` is
// the closing brace of an interpolation, not the start of a handle.
const BOUND_TEMPLATE_HANDLE = /(?:^|[\s("'`]|\u2066|\\u2066)@\$\{[^}]*\}/;
// Global and anchored per statement rather than per line: `let a = 1; let handle = `@${u}`;` puts two
// declarations on one line, and a single `exec` would record only the first. `[^;]*` stops the right
// hand side at the statement boundary so the second declaration is read on its own.
const BOUND_HANDLE = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;]+)?=\s*([^;]*)/g;

type BoundHandle = { name: string; line: number; isolated: boolean };

/**
 * Every binding whose template carries a handle, keyed by name and kept per line.
 *
 * Per line, not one per name: a second binding of the same name would otherwise overwrite the first,
 * and an isolated binding later in the file would hide an unisolated one earlier. Two bindings of one
 * name in a file is rare, and when it happens the safe reading is that any of them may be the one the
 * call receives - so the rule fails if any binding of a used name is unisolated.
 */
function boundHandles(source: string): BoundHandle[] {
  const found: BoundHandle[] = [];
  stripComments(source).split("\n").forEach((text, index) => {
    const trimmed = text.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("*")) return;
    BOUND_HANDLE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = BOUND_HANDLE.exec(trimmed)) !== null) {
      const [, name, right] = match;
      if (!BOUND_TEMPLATE_HANDLE.test(right)) continue;
      found.push({ name, line: index + 1, isolated: ISOLATED_TEMPLATE.test(right) });
    }
  });
  return found;
}

type PassedHandle = {
  path: string;
  line: number;
  text: string;
  binding: BoundHandle;
  /**
   * #521: the call sits inside `<bdi dir="ltr">`, which does the isolating. The string then correctly
   * carries no invisible characters, and flagging it would be a false positive - the direction that
   * gets a sweep switched off rather than one that merely misses a site.
   */
  isolatedByElement: boolean;
};

/**
 * The wrapper that isolates a run in the DOM - and only when the call is that element's own child.
 *
 * Testing for the tag alone was wrong twice over: `<bdi dir="ltr">{label}</bdi><p>{t(...)}</p>` has the
 * tag on the line while the call sits in a sibling, and `<span dir="ltr">{t(...)}</span>` is not a
 * bdi at all. Both were read as isolated, which turns the false-positive fix into a false negative of
 * the shape this rule exists to prevent. So the text between the bdi's `>` and the call may hold only
 * the opening brace of its child expression - anything else, including another tag, means the call is
 * not inside it.
 */
function callIsInsideBdiLtr(line: string, callIndex: number): boolean {
  const before = line.slice(0, callIndex);
  return /<bdi[^>]*\bdir\s*=\s*["']ltr["'][^>]*>\s*\{[^<]*$/.test(before);
}

type ScanSource = { path: string; text: string };

function passedHandleSites(sources: ScanSource[]): PassedHandle[] {
  return sources.flatMap(({ path, text: source }) => {
    const bindings = boundHandles(source);
    if (bindings.length === 0) return [];
    return source.split("\n").flatMap((text, index) => {
      const trimmed = text.trim();
      if (trimmed.startsWith("//") || trimmed.startsWith("*")) return [];
      if (!TRANSLATOR_CALL.test(trimmed)) return [];
      const used = bindings.filter((binding) => new RegExp(`\\b${binding.name}\\b`).test(trimmed));
      const call = TRANSLATOR_CALL.exec(trimmed);
      const isolatedByElement = call ? callIsInsideBdiLtr(trimmed, call.index) : false;
      return used.map((binding) => ({ path, line: index + 1, text: trimmed, binding, isolatedByElement }));
    });
  });
}

/**
 * The one definition of an offender: a site whose handle is isolated neither in the string nor by the
 * element around the call.
 *
 * There is deliberately only one entry point, and it takes *sites*. An earlier version took sources
 * and re-scanned them, while the tree guard passed it `handlesPassedToTranslators()` - already a list
 * of sites. It re-read each site's single line as a file, found no declarations, returned an empty
 * list, and the guard compared [] to [] and could not fail: green CI over a guard that had stopped
 * looking. One entry point taking sites makes that wiring impossible, and the fixture case below
 * proves the walk and the rule still produce an offender end to end.
 */
function offendingSites(sites: PassedHandle[]): PassedHandle[] {
  return sites.filter((site) => !site.binding.isolated && !site.isolatedByElement);
}

/**
 * The tree walk, parameterised so a committed case can point it at a fixture directory. The guard
 * calls it with the repository root and the scan set; the fixture case calls it with a temporary
 * directory holding one planted offender, which is the check that would have caught the empty-guard
 * defect the moment it appeared.
 */
function passedHandlesUnder(rootDir: string, dirs: string[]): PassedHandle[] {
  return passedHandleSites(
    dirs.flatMap((dir) => sourceFiles(join(rootDir, dir))).map((file) => ({
      path: relative(rootDir, file),
      text: readFileSync(file, "utf8"),
    }))
  );
}

function handlesPassedToTranslators(): PassedHandle[] {
  return passedHandlesUnder(ROOT, SENTENCE_DIRS);
}

describe("a handle bound to a name and passed into a translated sentence is isolated", () => {
  it("finds no unisolated binding in the tree today", () => {
    const offenders = offendingSites(handlesPassedToTranslators()).map(
      (site) => `${site.path}:${site.line} ${site.text.slice(0, 90)}`
    );
    expect(offenders).toEqual([]);
  });

  it("follows the name rather than the call, so the variable form cannot slip past", () => {
    const source = [
      "const title = `@${username} removed`;",
      't("friends.x", { name: title });',
    ].join("\n");
    const bindings = boundHandles(source);
    expect(bindings.map((binding) => binding.name)).toEqual(["title"]);
    expect(bindings[0].isolated).toBe(false);
  });

  it("accepts the isolated binding, in both the escape and the literal form", () => {
    const escaped = "const title = `\\u2066@${username}\\u2069 removed`;";
    const literal = "const title = `\u2066@${username}\u2069 removed`;";
    expect(boundHandles(escaped)[0].isolated).toBe(true);
    expect(boundHandles(literal)[0].isolated).toBe(true);
  });

  it("does not mistake an email address or ordinary copy for a handle", () => {
    const email = "const mail = `${local}@${domain}`;";
    const copy = "const note = `Email us at ${support} today`;";
    const at = "const label = `Reach the team at the address below`;";
    expect(boundHandles(email)).toEqual([]);
    expect(boundHandles(copy)).toEqual([]);
    expect(boundHandles(at)).toEqual([]);
  });
});

// ── The two shapes a reader escaped once, pinned so they cannot come back ───────────────────────
// A review found both of these after the rule was written: a type annotation hid the binding, and a
// second binding of the same name hid an unisolated first one. The fixes were one line each, and a
// planted run proved they worked - for one evening, in one pair of hands. These are the same two
// shapes as committed cases, so reverting either fix turns the suite red instead of passing quietly.
describe("the bound-handle rule fails on the shapes a reader can escape", () => {
  const offenders = (sources: ScanSource[]) =>
    offendingSites(passedHandleSites(sources)).map((site) => `${site.path}:${site.line}`);

  it("fails on a binding with a type annotation", () => {
    const text = ["const handle: string = `@${u}`;", 't("friends.x", { name: handle });'].join("\n");
    expect(offenders([{ path: "hooks/probe.ts", text }])).toEqual(["hooks/probe.ts:2"]);
  });

  it("fails when an unisolated binding is shadowed by an isolated one later in the file", () => {
    const text = [
      "const handle = `@${u}`;",
      "void handle;",
      "const handle = `\\u2066@${u}\\u2069`;",
      't("friends.x", { name: handle });',
    ].join("\n");
    expect(offenders([{ path: "hooks/probe.ts", text }])).toEqual(["hooks/probe.ts:4"]);
  });

  it("passes when the only binding of the name is isolated", () => {
    const text = ["const handle = `\\u2066@${u}\\u2069`;", 't("friends.x", { name: handle });'].join("\n");
    expect(offenders([{ path: "hooks/probe.ts", text }])).toEqual([]);
  });
});

// ── The two gaps UI's probes found in #520, pinned so they stay closed ─────────────────────────
// Both are the same class as the escapes above: a shape the reader could not see, or could not stop
// seeing. The false positive comes first because that is the one that gets a sweep switched off.
// The defect this pins: the tree guard was once wired so it re-scanned each site's own line, found
// nothing, and compared [] to []. It stayed green while a plain offender sat in the tree. A case that
// walks a real directory and finds a real file is the only kind that notices the guard has stopped
// looking, so this plants one in a temporary directory and runs the same walk the guard runs.
describe("the tree walk finds a planted offender end to end", () => {
  it("reports an unwrapped handle in a file under the scan set", () => {
    const root = mkdtempSync(join(tmpdir(), "handle-sweep-"));
    try {
      mkdirSync(join(root, "components"), { recursive: true });
      writeFileSync(
        join(root, "components", "probe.ts"),
        [
          'export const h = (u: string, t: (k: string) => string) => {',
          "  const handle = `@${u}`;",
          '  return t("friends.x", { name: handle });',
          "};",
        ].join("\n")
      );
      const offenders = offendingSites(passedHandlesUnder(root, ["components"])).map(
        (site) => `${site.path}:${site.line}`
      );
      expect(offenders).toEqual(["components/probe.ts:3"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("the bound-handle rule reads a bdi wrapper, and every declaration on a line", () => {
  const offenders = (sources: ScanSource[]) =>
    offendingSites(passedHandleSites(sources)).map((site) => `${site.path}:${site.line}`);

  it("does not flag a call inside <bdi dir=\"ltr\">, which is already isolating", () => {
    const text = [
      "const handle = `@${u}`;",
      'export const F = (u: string) => <bdi dir="ltr">{t("friends.x", { name: handle })}</bdi>;',
    ].join("\n");
    expect(offenders([{ path: "components/probe.tsx", text }])).toEqual([]);
  });

  it("flags a call that only shares a line with a bdi element", () => {
    const text = [
      "const handle = `@${u}`;",
      'export const F = (u: string) => <><bdi dir="ltr">{label}</bdi><p>{t("friends.x", { name: handle })}</p></>;',
    ].join("\n");
    expect(offenders([{ path: "components/probe.tsx", text }])).toEqual(["components/probe.tsx:2"]);
  });

  it("flags a call inside a span that carries dir=ltr, because a span is not the handle element", () => {
    const text = [
      "const handle = `@${u}`;",
      'export const F = (u: string) => <span dir="ltr">{t("friends.x", { name: handle })}</span>;',
    ].join("\n");
    expect(offenders([{ path: "components/probe.tsx", text }])).toEqual(["components/probe.tsx:2"]);
  });

  it("still flags the same call when nothing wraps it", () => {
    const text = [
      "const handle = `@${u}`;",
      'export const F = (u: string) => <p>{t("friends.x", { name: handle })}</p>;',
    ].join("\n");
    expect(offenders([{ path: "components/probe.tsx", text }])).toEqual(["components/probe.tsx:2"]);
  });

  it("reads a second declaration on the same line", () => {
    const text = [
      "let a = 1; let handle = `@${u}`;",
      't("friends.x", { name: handle });',
    ].join("\n");
    expect(offenders([{ path: "hooks/probe.ts", text }])).toEqual(["hooks/probe.ts:2"]);
  });
});

// ── Shape 5: a template-literal handle this tree renders itself ─────────────────────────────────
// #594: shape 1 scans for the literal `@{`, so `@${u}` is invisible to it, and shapes 3 and 4 only
// see a template handle when it reaches a translator call. A handle built in a template and rendered
// as JSX was outside every rule: #591's picker line could lose its isolates and the sweep stayed
// green, which is the hole this closes.
//
// WHAT THIS COVERS, and what it does not, because a source scan that overclaims is worse than one
// that says where it stops:
//   * covers a template handle rendered inline on its own line, and one bound to a name and rendered
//     inside an element that is still open at the render - not merely an element that appears above it;
//   * covers the translator forms through the same isolation test, so one rule now answers for all of
//     them rather than three answering for none of this one;
//   * covers a concatenated handle, `"@" + u` or `u + "@"`, which is the same value one spelling away;
//   * does NOT cover a template handle passed as a JSX prop, `subtitle={`@${u}`}`. The consumer
//     decides there and the consumer may isolate it in another file - `qr-share-modal.tsx` does
//     exactly that, with `subtitle.startsWith("@") ? <bdi dir="ltr">{subtitle}</bdi> : subtitle`. A
//     source scan cannot see through a prop, so this rule promises nothing about that spelling rather
//     than flagging the one site that gets it right by delegating. The prop is stripped out of a line
//     and the rest of the line is still read, so a prop cannot hide an inline handle beside it.
//   * does NOT cover a handle assembled some other way - `["@", u].join("")`, a template built across
//     lines, or a value returned by a helper that does any of these. The three spellings above are the
//     ones this repository writes; anything else is a gap that is written down here rather than
//     discovered by the next person to add one.
const JSX_PROP_TEMPLATE = /[A-Za-z_$][\w$]*=\{\s*`[^`]*@\$\{[^}]*\}`[^}]*\}/g;
const CONCAT_HANDLE = /(?:["']@["']\s*\+|\+\s*["']@["'])/;
const ISOLATE_PRESENT = /(?:\u2066|\\u2066)/;
const TAG = /<(\/?)([A-Za-z][\w.-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
/** `dir="ltr"` and `dir='ltr'` are the same attribute; a scan that reads only one spelling is half a rule. */
const LTR_ATTR = /\bdir\s*=\s*["']ltr["']/;

/** How far above a render an unclosed `dir="ltr"` element is still that render's container. */
const LTR_LOOKBACK = 6;

/**
 * Is the end of `context` inside an element that carries `dir="ltr"`?
 *
 * #594 review: the first version asked whether a `dir="ltr"` tag appeared on one of the four lines
 * above the render, which accepted a container that had already closed - `<div dir="ltr">{u}</div><p>
 * {h}</p>` was green while the handle sat in the `<p>`. This walks the tags in the text before the
 * render and keeps a stack, so a closed element is popped and cannot vouch for what follows it. It is
 * a small parser rather than a smarter regex on purpose: the property being checked is nesting, and a
 * regex cannot hold a stack.
 */
function insideLtrElement(context: string): boolean {
  const stack: { tag: string; ltr: boolean }[] = [];
  TAG.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TAG.exec(context)) !== null) {
    const [, closing, tag, attrs, selfClosing] = match;
    if (closing) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    if (selfClosing) continue;
    stack.push({ tag, ltr: LTR_ATTR.test(attrs) });
  }
  return stack.some((entry) => entry.ltr);
}

/** The text above and to the left of a position, which is what `insideLtrElement` reads. */
function contextBefore(lines: string[], index: number, column: number): string {
  const from = Math.max(0, index - LTR_LOOKBACK);
  return lines.slice(from, index).join("\n") + "\n" + lines[index].slice(0, column);
}

/**
 * #678: a handle isolated by a helper, which the call site cannot show.
 *
 * `const run = (v) => `\u2066${v}\u2069`` then `from: run(`@${u}`)` renders an isolated handle, and
 * this scan reported it as unisolated because the markers live in the helper's body rather than
 * beside the interpolation. The cheap way to green that is to inline the markers at every call site,
 * which deletes working isolation to satisfy a scan - the outcome a guard must not produce.
 *
 * The recognition is deliberately narrow: the helper has to be declared in the same file, its body
 * has to be a template whose entire content is the isolates around its own parameter, and the call
 * has to pass the handle template as the sole argument. A helper that does not isolate still fires,
 * and the fixtures below hold that property rather than the happy path.
 */
const HELPER_DECL = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:\(\s*([A-Za-z_$][\w$]*)[^)]*\)|([A-Za-z_$][\w$]*))\s*=>\s*([^;\n]*)/g;
const ISOLATE_OPEN = "(?:\\u2066|\\\\u2066)";
const ISOLATE_CLOSE = "(?:\\u2069|\\\\u2069)";

/** Names of helpers in this file whose body wraps their own parameter in the isolates. */
function isolatingHelpers(source: string): Set<string> {
  const names = new Set<string>();
  // Stripped here rather than at the call site, because that is this file's contract: every reader
  // takes raw source and reads it correctly, and no caller passes pre-stripped text. A commented-out
  // declaration must not vouch for a live call site - #626's commented-out tag, in a new place.
  for (const match of stripComments(source).matchAll(HELPER_DECL)) {
    const param = match[2] ?? match[3];
    const body = (match[4] ?? "").trim();
    if (!param || !body.startsWith("`") || !body.endsWith("`")) continue;
    const inner = body.slice(1, -1);
    if (new RegExp(`^${ISOLATE_OPEN}\\$\\{\\s*${param}\\s*\\}${ISOLATE_CLOSE}$`).test(inner)) names.add(match[1]);
  }
  return names;
}

/**
 * Whether this line passes the handle template to one of those helpers as its only argument.
 *
 * Index arithmetic rather than one regex over the line: the template carrying the handle starts at
 * the backtick before it and ends at the next backtick, and the call has to open immediately before
 * that and close immediately after it. `run(x, `@${u}`)` is therefore not covered - the helper's
 * parameter would not be the handle.
 */
function isolatedByHelper(text: string, handleIndex: number, helpers: Set<string>): boolean {
  if (handleIndex === -1 || helpers.size === 0) return false;
  const start = text.lastIndexOf("`", handleIndex);
  const end = text.indexOf("`", handleIndex);
  if (start === -1 || end === -1) return false;
  const call = /([A-Za-z_$][\w$]*)\s*\(\s*$/.exec(text.slice(0, start));
  if (!call || !helpers.has(call[1])) return false;
  return /^\s*\)/.test(text.slice(end + 1));
}

type TemplateSite = { path: string; line: number; text: string; why: string };

function templateHandleOffenders(sources: ScanSource[]): TemplateSite[] {
  const out: TemplateSite[] = [];
  for (const { path, text: source } of sources) {
    const lines = stripComments(source).split("\n");
    const bindings = boundHandles(source);
    // #678: the helpers declared in this file, read once per source rather than per line.
    const helpers = isolatingHelpers(source);
    lines.forEach((raw, index) => {
      const trimmed = raw.trim();
      if (trimmed.startsWith("//") || trimmed.startsWith("*")) return;

      // A prop's own template is out of scope, but the rest of the line is not: strip the prop spans
      // and read what is left, so `subtitle={`@${u}`}` cannot hide an inline `{`@${v}`}` beside it.
      const text = trimmed.replace(JSX_PROP_TEMPLATE, " ");

      const handleIndex = text.search(TEMPLATE_HANDLE);
      const concatIndex = text.search(CONCAT_HANDLE);
      if (handleIndex === -1 && concatIndex === -1) return;
      const at = handleIndex === -1 ? concatIndex : handleIndex;

      if (ISOLATE_PRESENT.test(text.slice(0, at + 1))) return;
      // The same line's own container, counted from the handle outwards rather than from the line's
      // start: `<div dir="ltr">{u}</div>` on one line does not vouch for a handle after it.
      const above = lines.slice(Math.max(0, index - LTR_LOOKBACK), index).join("\n");
      if (insideLtrElement(above + "\n" + text.slice(0, at))) return;
      // #678: isolated by a helper declared in this file - the markers are in its body, not here.
      if (isolatedByHelper(text, handleIndex, helpers)) return;

      // A binding is rendered somewhere else, so its container is judged at the render site. A
      // function-valued binding never gets here: see `functionValued` on BoundHandle.
      // #626 review, fix 3, and where it stops. The exemption is "this line carries an arrow", and it
      // has to stay that wide: nothing at line level separates `(u) => `@${u}`` from
      // `onClick={() => go()}`, so a line with any arrow is read as a render line and judged on its own
      // contents. Narrowing it to "the arrow's body is the template" was the obvious reading and it is
      // the wrong direction - the line then falls into the binding path below and is excused by one
      // guarded call site, so `<button onClick={() => go()}>{`@${u}`}</button>` went green while the
      // handle was unisolated. The probe below pins that, and it fails on the narrowed version.
      const binding = trimmed.includes("=>") ? undefined : bindings.find((b) => b.line === index + 1);
      if (binding) {
        const uses = lines
          .map((l, i) => ({ l: l.trim(), i }))
          .filter(({ l, i }) => {
            if (i === index) return false;
            if (l.startsWith("//") || l.startsWith("*")) return false;
            return new RegExp(`\\b${binding.name}\\b`).test(l);
          });
        // At least one render, not every mention: a binding is also mentioned in its own conditionals
        // (`{handle ? (`), and demanding a container for those would flag correct code. The limitation
        // is stated rather than hidden: one guarded render and one unguarded one in the same file
        // passes this rule, and the DOM test is what catches that.
        const guarded = uses.some(({ l, i }) => {
          const col = l.search(new RegExp(`\\b${binding.name}\\b`));
          return col !== -1 && insideLtrElement(contextBefore(lines, i, col));
        });
        if (guarded) return;
        out.push({ path, line: index + 1, text: trimmed, why: `bound as ${binding.name}, rendered outside an open dir=ltr element` });
        return;
      }

      out.push({
        path,
        line: index + 1,
        text: trimmed,
        why: concatIndex !== -1 && handleIndex === -1
          ? "concatenated handle with no isolate and no open dir=ltr element"
          : "template handle with no isolate and no open dir=ltr element",
      });
    });
  }
  return out;
}

function templateHandlesUnder(rootDir: string, dirs: string[]) {
  return templateHandleOffenders(
    dirs.flatMap((dir) => sourceFiles(join(rootDir, dir))).map((file) => ({
      path: relative(rootDir, file),
      text: readFileSync(file, "utf8"),
    }))
  );
}

describe("#594 a template-literal handle rendered in this tree is isolated", () => {
  const offenders = (sources: ScanSource[]) =>
    templateHandleOffenders(sources).map((site) => `${site.path}:${site.line} ${site.why}`);

  it("finds no unisolated template handle in the tree today", () => {
    expect(templateHandlesUnder(ROOT, SENTENCE_DIRS).map((s) => `${s.path}:${s.line} ${s.why}`)).toEqual([]);
  });

  it("fails when the picker's isolates are removed, which is the regression #594 names", () => {
    const source = [
      "const memberChoiceLabel = (m: { username: string }) =>",
      "  `Sam (@${m.username})`;",
      "export const F = (m: { username: string }) => <option>{memberChoiceLabel(m)}</option>;",
    ].join("\n");
    expect(offenders([{ path: "components/probe.tsx", text: source }])).toEqual([
      "components/probe.tsx:2 template handle with no isolate and no open dir=ltr element",
    ]);
  });

  it("passes the same line once the isolates are back", () => {
    const source = [
      "const memberChoiceLabel = (m: { username: string }) =>",
      "  `Sam (\\u2066@${m.username}\\u2069)`;",
      "export const F = (m: { username: string }) => <option>{memberChoiceLabel(m)}</option>;",
    ].join("\n");
    expect(offenders([{ path: "components/probe.tsx", text: source }])).toEqual([]);
  });

  it("fails when a bound handle's render loses its open dir=ltr container", () => {
    const withLtr = ["const handle = `@${u}`;", 'export const F = (u: string) => <p dir="ltr">{handle}</p>;'].join("\n");
    const withoutLtr = ["const handle = `@${u}`;", "export const F = (u: string) => <p>{handle}</p>;"].join("\n");
    expect(offenders([{ path: "components/probe.tsx", text: withLtr }])).toEqual([]);
    expect(offenders([{ path: "components/probe.tsx", text: withoutLtr }])).toHaveLength(1);
  });

  // #678: the sweep reported a handle isolated by a helper as unisolated, because the markers are in
  // the helper's body rather than beside the interpolation. The first case below is red before this
  // change and green after it; the three after it are the property that has to survive - a helper that
  // does not isolate, or isolates something else, or is not handed the handle alone, still fires.
  it("#678 does not flag a handle isolated by a helper declared in the same file", () => {
    const source = [
      "const run = (value: string) => `\\u2066${value}\\u2069`;",
      "export const S = (u: string) => ({ from: run(`@${u}`) });",
    ].join("\n");
    expect(offenders([{ path: "hooks/probe.ts", text: source }])).toEqual([]);
  });

  it("#678 still flags the same call when the helper does not isolate", () => {
    const source = [
      "const run = (value: string) => `${value}`;",
      "export const S = (u: string) => ({ from: run(`@${u}`) });",
    ].join("\n");
    expect(offenders([{ path: "hooks/probe.ts", text: source }])).toEqual([
      "hooks/probe.ts:2 template handle with no isolate and no open dir=ltr element",
    ]);
  });

  it("#678 does not accept a helper that isolates something other than its parameter", () => {
    const source = [
      "const run = (value: string) => `\\u2066${other}\\u2069`;",
      "export const S = (u: string) => ({ from: run(`@${u}`) });",
    ].join("\n");
    expect(offenders([{ path: "hooks/probe.ts", text: source }])).toHaveLength(1);
  });

  it("#678 does not let a commented-out helper vouch for a live call", () => {
    // #626 in a new place: the declaration is commented out, so it isolates nothing, and the call
    // site is live and unisolated. Reading the helper set from raw source made this pass silently.
    const source = [
      "// const run = (value: string) => `\\u2066${value}\\u2069`;",
      "export const S = (u: string) => ({ from: run(`@${u}`) });",
    ].join("\n");
    expect(offenders([{ path: "hooks/probe.ts", text: source }])).toHaveLength(1);
  });

  it("#678 does not recognise a helper declared in another file", () => {
    // The same-file count, pinned: the recogniser only ever sees one source at a time, so a helper
    // imported from elsewhere is not guessed at and the call site is still reported.
    const helper = ["const run = (value: string) => `\\u2066${value}\\u2069`;"].join("\n");
    const user = ["export const S = (u: string) => ({ from: run(`@${u}`) });"].join("\n");
    expect(
      offenders([
        { path: "hooks/helper.ts", text: helper },
        { path: "hooks/probe.ts", text: user },
      ])
    ).toHaveLength(1);
  });

  it("#678 does not accept the handle template as anything but the only argument", () => {
    const source = [
      "const run = (a: string, b: string) => `\\u2066${b}\\u2069`;",
      'export const S = (u: string) => ({ from: run("x", `@${u}`) });',
    ].join("\n");
    expect(offenders([{ path: "hooks/probe.ts", text: source }])).toHaveLength(1);
  });

  it("does not accept a dir=ltr element that has already closed beside the render", () => {
    // #594 review: the first version read the window above the render and was green here.
    const source = [
      "const h = `@${u}`;",
      "export const F = (u: string) => <><div dir=\"ltr\">{u}</div><p>{h}</p></>;",
    ].join("\n");
    expect(offenders([{ path: "components/probe.tsx", text: source }])).toEqual([
      "components/probe.tsx:1 bound as h, rendered outside an open dir=ltr element",
    ]);
  });

  it("still reads an inline handle that shares a line with a prop's template", () => {
    // #594 review: skipping the whole line lost the neighbour.
    const source = "export const F = (u: string, v: string) => <Card subtitle={`@${u}`}>{`@${v}`}</Card>;";
    expect(offenders([{ path: "components/probe.tsx", text: source }])).toEqual([
      "components/probe.tsx:1 template handle with no isolate and no open dir=ltr element",
    ]);
  });

  it("catches a concatenated handle in both spellings, and accepts an isolated one", () => {
    const after = 'export const F = (u: string) => <span>{"@" + u}</span>;';
    const before = "export const F = (u: string) => <span>{u + '@'}</span>;";
    const isolated = 'export const F = (u: string) => <span>{"\\u2066@" + u + "\\u2069"}</span>;';
    expect(offenders([{ path: "components/probe.tsx", text: after }])).toEqual([
      "components/probe.tsx:1 concatenated handle with no isolate and no open dir=ltr element",
    ]);
    expect(offenders([{ path: "components/probe.tsx", text: before }])).toEqual([
      "components/probe.tsx:1 concatenated handle with no isolate and no open dir=ltr element",
    ]);
    expect(offenders([{ path: "components/probe.tsx", text: isolated }])).toEqual([]);
  });

  it("leaves a handle passed as a prop alone, and says why in the rule rather than in a comment here", () => {
    const source = 'export const F = (u: string) => <Modal subtitle={`@${u}`} />;';
    expect(offenders([{ path: "components/probe.tsx", text: source }])).toEqual([]);
  });

  it("still fails on the literal @{ form, so the new coverage did not replace the old", () => {
    const source = "export const F = (u: string) => <span>@{u}</span>;";
    const found = handleLines(source).filter((l) => !l.text.includes('<bdi dir="ltr">'));
    expect(found).toHaveLength(1);
  });
});

// ── The three shapes #626 review found in the walker itself ─────────────────────────────────────
// Each is a false verdict produced by reading the file as text: a comment parsed as a tag, one
// spelling of an attribute read and the other not, and a line-level test for an arrow standing in for
// a property of the binding. They are here as committed cases so reverting any of the three fixes
// turns the suite red rather than passing quietly.
describe("#626 the walker reads code rather than comments", () => {
  const offenders = (sources: ScanSource[]) =>
    templateHandleOffenders(sources).map((site) => `${site.path}:${site.line} ${site.why}`);

  it("does not let a commented-out opening tag vouch for a render", () => {
    const source = 'export const F = (u: string) => <p>{/* <div dir="ltr"> */}{`@${u}`}</p>;';
    expect(offenders([{ path: "components/probe.tsx", text: source }])).toEqual([
      "components/probe.tsx:1 template handle with no isolate and no open dir=ltr element",
    ]);
  });

  it("does not let a commented-out closing tag unguard a render inside the element", () => {
    const source = [
      "const handle = `@${u}`;",
      "export const F = (u: string) => (",
      '  <div dir="ltr">',
      "    {/* the close is written here in prose: </div> */}",
      "    {handle}",
      "  </div>",
      ");",
    ].join("\n");
    expect(offenders([{ path: "components/probe.tsx", text: source }])).toEqual([]);
  });

  it("reads a line comment as a comment, not as a tag", () => {
    const source = [
      "const handle = `@${u}`;",
      "export const F = (u: string) => (",
      '  <div dir="ltr">',
      "    // </div> closes it later",
      "    {handle}",
      "  </div>",
      ");",
    ].join("\n");
    expect(offenders([{ path: "components/probe.tsx", text: source }])).toEqual([]);
  });
});

describe("#626 dir='ltr' is the same attribute as dir=\"ltr\"", () => {
  const templates = (sources: ScanSource[]) =>
    templateHandleOffenders(sources).map((site) => `${site.path}:${site.line} ${site.why}`);
  const passed = (sources: ScanSource[]) =>
    offendingSites(passedHandleSites(sources)).map((site) => `${site.path}:${site.line}`);

  it("accepts the single-quoted spelling on the element and on a bdi", () => {
    const element = ["const handle = `@${u}`;", "export const F = (u: string) => <p dir='ltr'>{handle}</p>;"].join("\n");
    const bdi = [
      "const handle = `@${u}`;",
      "export const F = (u: string, t: (k: string) => string) => <bdi dir='ltr'>{t(\"friends.x\", { name: handle })}</bdi>;",
    ].join("\n");
    expect(templates([{ path: "components/probe.tsx", text: element }])).toEqual([]);
    expect(passed([{ path: "components/probe.tsx", text: bdi }])).toEqual([]);
  });

  it("still flags the double-quoted rtl element, so the attribute is read and not merely matched", () => {
    const text = ["const handle = `@${u}`;", 'export const F = (u: string) => <p dir="rtl">{handle}</p>;'].join("\n");
    expect(templates([{ path: "components/probe.tsx", text }])).toEqual([
      "components/probe.tsx:1 bound as handle, rendered outside an open dir=ltr element",
    ]);
  });
});

describe("#626 a function-valued binding is a render, and a callback arrow cannot exempt a render", () => {
  const offenders = (sources: ScanSource[]) =>
    templateHandleOffenders(sources).map((site) => `${site.path}:${site.line} ${site.why}`);

  it("flags a render on a callback-arrow line even when the function is also called somewhere guarded", () => {
    const source = [
      "export const F = (u: string) => <button onClick={() => go()}>{`@${u}`}</button>;",
      'export const G = () => <p dir="ltr">{F("x")}</p>;',
    ].join("\n");
    expect(offenders([{ path: "components/probe.tsx", text: source }])).toEqual([
      "components/probe.tsx:1 template handle with no isolate and no open dir=ltr element",
    ]);
  });

  it("never excuses a function-valued binding by a guarded call site", () => {
    const source = [
      "const label = (u: string) => `@${u}`;",
      'export const F = (u: string) => <p dir="ltr">{label(u)}</p>;',
    ].join("\n");
    const sites = offenders([{ path: "components/probe.tsx", text: source }]);
    expect(sites).toHaveLength(1);
    expect(sites[0]).toContain("components/probe.tsx:1");
  });

  it("still passes a value binding rendered inside an open dir=ltr element", () => {
    const source = ["const handle = `@${u}`;", 'export const F = (u: string) => <p dir="ltr">{handle}</p>;'].join("\n");
    expect(offenders([{ path: "components/probe.tsx", text: source }])).toEqual([]);
  });
});
