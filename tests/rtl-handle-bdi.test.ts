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
