// @vitest-environment node
// A handle is left-to-right inside a right-to-left page. "@etuw" in an RTL paragraph renders as
// "etuw@", because the "@" is neutral and takes the paragraph's direction, so it lands on the far side
// of the Latin run. It looked right in English and wrong in Arabic on the same component.
//
// Eight sites were known; a sweep for the class found four more, including the profile header, which
// rendered "7play_519 @". This test is the sweep, so the next "@handle" cannot land without one.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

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

/** Lines that render a handle, and are not a comment. */
function handleLines(source: string): { line: number; text: string }[] {
  const found: { line: number; text: string }[] = [];
  source.split("\n").forEach((text, index) => {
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
  const lines = source.split("\n");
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
        return !opening.includes('dir="ltr"');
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
