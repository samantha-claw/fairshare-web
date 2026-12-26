// @vitest-environment node
// #502: a physical-direction utility in a component that renders in both directions is a bug the suite
// cannot see. #497, #498 and #499 were each found by eye; #501's reviewer reverted the activity rail's
// six logical classes (`ps-10`, `start-[18px]`, `start-0`) and every test stayed green, which is the
// argument the shadow-token guard (#484) and the translation-key guard (#494) already won for their
// classes.
//
// This asserts the invariant rather than today's strings: no component class names a physical side,
// unless the allowlist below carries it with a reason. The allowlist is a ratchet, not a parking lot -
// an entry that stops being needed fails the second test, so the list can only shrink, and every entry
// names the file, the class and why it is still there.
//
// What it is not: a render check. It does not prove the rail mirrors; it proves the class that mirrors
// it is still logical. The rendered proof is the capture work in #501.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  hitKey,
  physicalDirectionUtility,
  scanDirectionUtilities,
  type DirectionHit,
  type Source,
} from "./fixtures/direction-utilities";
import { DIRECTION_ALLOWLIST } from "./fixtures/direction-utilities-allowlist";

const root = fileURLToPath(new URL("..", import.meta.url));

function sourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) sourceFiles(path, found);
    else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) found.push(path);
  }
  return found;
}

// Every directory that can hold a class string: the components themselves, and the hooks, helpers and
// types that build one for them. The list is walked rather than enumerated, so a file added anywhere
// under these five roots is in scope on the day it lands - a hand-picked file list is how the original
// defect survived a sweep. `scripts/`, `e2e/` and the test tree are out: they do not render.
//
// WHAT THIS READER CANNOT SEE, stated so the scope is not mistaken for completeness: it reads class
// strings in a JSX `className`/`class` attribute and in a call to `cn`/`clsx`/`classNames`/`cx`/
// `twMerge`/`cva`. A class built elsewhere and passed in as a bare constant - `const cls = "ml-2"` -
// is invisible to it, which is one of the reasons the rendered capture in #528's checklist exists and
// this check is not offered as a substitute for it.
const sources: Source[] = ["app", "components", "hooks", "lib", "types"]
  .flatMap((dir) => sourceFiles(dir))
  .map((path) => ({ path, text: readFileSync(join(root, path), "utf8") }));

const hits = scanDirectionUtilities(sources);
// A class inside an explicit `dir="ltr"` element names the side on purpose - an `@handle` in an RTL
// page is the case - so it is reported here and never failed.
const offenders = hits.filter((hit) => !hit.insideExplicitLtr);
const allowlisted = (hit: DirectionHit) => hitKey(hit) in DIRECTION_ALLOWLIST;

function describeHit(hit: DirectionHit): string {
  return `${hit.file}:${hit.line} \`${hit.token}\` (${hit.names})`;
}

describe("#502 no component class names a physical side", () => {
  it("has no physical-direction utility outside the allowlist", () => {
    const unexpected = offenders.filter((hit) => !allowlisted(hit));
    expect(
      unexpected,
      `these classes name a side of the screen, which mirrors in Arabic. Use the logical utility ` +
        `(ps-/pe-, ms-/me-, start-/end-, text-start/text-end, border-s/border-e, rounded-s/rounded-e), ` +
        `or add the entry to tests/fixtures/direction-utilities-allowlist.ts with a reason and the ` +
        `sweep issue that owns it:\n${unexpected.map(describeHit).join("\n")}`
    ).toEqual([]);
  });

  it("keeps the allowlist honest: every entry is still needed, and says why", () => {
    const present = new Set(offenders.map(hitKey));
    const stale = Object.keys(DIRECTION_ALLOWLIST).filter((key) => !present.has(key));
    expect(
      stale,
      `these allowlist entries no longer match a physical-direction utility, so the entry is stale - ` +
        `delete it in the same change that fixed the class:\n${stale.join("\n")}`
    ).toEqual([]);

    const unexplained = Object.entries(DIRECTION_ALLOWLIST).filter(
      ([, reason]) => reason.trim().length < 20 || !/#\d+/.test(reason)
    );
    expect(
      unexplained,
      `every allowlist entry needs a reason and the issue that owns it:\n${unexplained
        .map(([key, reason]) => `${key} -> ${JSON.stringify(reason)}`)
        .join("\n")}`
    ).toEqual([]);
  });

  it("labels every section with the number of entries under it", () => {
    // #571: the total alone only catches net drift. Move one label up and another down by the same
    // amount and the sum still holds while two sections lie - DB and API each built that case, and
    // both passed. So each label is checked against the entries actually under it, and the total is
    // kept as well because it catches a label wrong without a partner.
    const source = readFileSync(join(root, "tests/fixtures/direction-utilities-allowlist.ts"), "utf8");

    const sections: { file: string; label: number; entries: number }[] = [];
    let current: (typeof sections)[number] | null = null;
    for (const line of source.split("\n")) {
      const label = /^ {2}\/\/ (.+?\.tsx) \((\d+)\)$/.exec(line);
      if (label) {
        current = { file: label[1], label: Number(label[2]), entries: 0 };
        sections.push(current);
        continue;
      }
      const entry = /^ {2}"([^"]+)":/.exec(line);
      if (entry && current && entry[1].startsWith(`${current.file}:`)) current.entries += 1;
    }

    // #510 emptied the list, and an empty list has no sections to label. The precondition is what the
    // sweep invalidated, not the check: with no entries the label assertions below have nothing to
    // compare, so the honest statement is that there are no sections either. Any entry brings the
    // sections back and this branch stops applying.
    if (Object.keys(DIRECTION_ALLOWLIST).length === 0) {
      expect(sections, "an empty allowlist has no sections").toEqual([]);
      return;
    }
    expect(sections.length, "one labelled section per file in the list").toBeGreaterThan(0);
    const wrong = sections
      .filter((section) => section.label !== section.entries)
      .map(
        (section) =>
          `${section.file}: label says ${section.label}, ${section.entries} ` +
          `${section.entries === 1 ? "entry is" : "entries are"} under it`
      );
    expect(wrong, `every section label must match the entries under it:\n${wrong.join("\n")}`).toEqual([]);

    const summed = sections.reduce((total, section) => total + section.label, 0);
    expect(summed, "the labels add up to the entries the list holds").toBe(
      Object.keys(DIRECTION_ALLOWLIST).length
    );
  });

  it("never allowlists a class the reader already knows is correct", () => {
    const correct = hits.filter((hit) => hit.insideExplicitLtr).map(hitKey);
    const needless = correct.filter((key) => key in DIRECTION_ALLOWLIST);
    expect(
      needless,
      `these sit inside an explicit dir="ltr" element, so they are correct as written and must not be ` +
        `allowlisted - the entry would hide the reason:\n${needless.join("\n")}`
    ).toEqual([]);
  });
});

// The reader has to be right about the tree before it is loud. #494's first version invented seven
// offenders because it could not tell a translator passed as a parameter from one used directly; a
// guard with false positives gets suppressed, so the shapes that must NOT match are pinned here.
describe("#502 the reader reads classes, not substrings", () => {
  const scan = (path: string, text: string) => scanDirectionUtilities([{ path, text }]);

  it("matches the utilities that name a side, with their variants and signs", () => {
    const found = scan(
      "components/probe.tsx",
      `export const A = () => (
        <div className="relative pl-10 md:pr-2 -left-32 text-right border-l-2 rounded-r-lg start-0" />
      );`
    );
    expect(found.map((hit) => hit.token).sort()).toEqual(
      ["-left-32", "border-l-2", "md:pr-2", "pl-10", "rounded-r-lg", "text-right"].sort()
    );
  });

  it("does not match a longer utility that merely starts with one", () => {
    const found = scan(
      "components/probe.tsx",
      `export const A = () => <div className="rounded-lg rounded-t-md border-ring text-balance" />;`
    );
    expect(found).toEqual([]);
  });

  // #529: the corner radii name a side the same way the edges do. `rounded-t`/`rounded-b` are not sides,
  // and the logical forms are what a fixed corner looks like, so neither may be caught.
  it("matches the four physical corner radii and nothing that merely starts like one", () => {
    const found = scan(
      "components/probe.tsx",
      `export const A = () => (
        <div className="rounded-tl-lg rounded-tr-md rounded-bl rounded-br-sm rounded-t rounded-b rounded-lg rounded-s rounded-e rounded-ss-lg rounded-se-lg rounded-es-lg rounded-ee-lg" />
      );`
    );
    expect(found.map((hit) => hit.token).sort()).toEqual(
      ["rounded-bl", "rounded-br-sm", "rounded-tl-lg", "rounded-tr-md"].sort()
    );
  });

  // #631: the stroke on one side is the same defect as the radius one property over, and it was in the
  // allowlist rather than in the reader's tests, so nothing proved the reader could name it. These are
  // the spellings the four QR brackets used and the ones the fix replaced.
  it("names a border on one side in both spellings and leaves the logical pair silent", () => {
    const found = scan(
      "components/probe.tsx",
      `export const A = () => (
        <div className="border-l-[3px] border-r-[3px] border-l border-r-2 border-s-[3px] border-e-[3px] border-t-[3px] border-b-[3px] border-indigo-400 border-ring" />
      );`
    );
    expect(found.map((hit) => hit.token).sort()).toEqual(
      ["border-l", "border-l-[3px]", "border-r-2", "border-r-[3px]"].sort()
    );
  });

  it("does not match a class name embedded in another word, or a comment", () => {
    const found = scan(
      "components/probe.tsx",
      `// pl-10 was here before #501 moved it to ps-10
       export const A = () => <div className="example-pl-thing not-left-0" />;`
    );
    expect(found).toEqual([]);
  });

  it("finds a class built through cn(), a template literal, or a conditional", () => {
    const found = scan(
      "components/probe.tsx",
      "export const A = ({ on }: { on: boolean }) => (\n" +
        '  <div className={cn("base", on && "pl-2", `text-${on ? "left" : "right"}`)} />\n' +
        ");"
    );
    expect(found.map((hit) => hit.token)).toEqual(["pl-2"]);
  });

  it("treats a class inside an explicit dir=ltr element as correct, not as an offender", () => {
    const found = scan(
      "components/probe.tsx",
      `export const A = () => <p dir="ltr" className="text-left pl-2">@handle</p>;`
    );
    expect(found.map((hit) => [hit.token, hit.insideExplicitLtr]).sort()).toEqual([
      ["pl-2", true],
      ["text-left", true],
    ]);
  });

  it("reports the line the class is on", () => {
    const found = scan("components/probe.tsx", `export const A = () => (\n  <div className="pl-1" />\n);`);
    expect(found.map((hit) => hit.line)).toEqual([2]);
  });

  it("knows which side a class names, for the failure message", () => {
    expect(physicalDirectionUtility("ps-10")).toBeNull();
    expect(physicalDirectionUtility("start-0")).toBeNull();
    expect(physicalDirectionUtility("text-start")).toBeNull();
    expect(physicalDirectionUtility("pl-10")).toBe("padding or margin on one side");
    expect(physicalDirectionUtility("right-1/2")).toBe("inset on one side");
    expect(physicalDirectionUtility("rounded-tl-lg")).toBe("corner rounding on one side");
    expect(physicalDirectionUtility("rounded-br")).toBe("corner rounding on one side");
    expect(physicalDirectionUtility("rounded-t")).toBeNull();
    expect(physicalDirectionUtility("rounded-b")).toBeNull();
    expect(physicalDirectionUtility("rounded-s")).toBeNull();
    expect(physicalDirectionUtility("rounded-e")).toBeNull();
    expect(physicalDirectionUtility("rounded-ss-lg")).toBeNull();
  });
});

// #631: the bracket's stroke side and its inset side are the same side. Both are logical now, so this
// reads the two together instead of asserting a string: `start-0` is the inline start and the stroke
// that wraps its outside is `border-s`, in either direction. A bracket left on a physical `border-l`
// renders correctly in English and inside-out in Arabic, which is exactly the shape that got through
// the first sweep, so the pair is what is checked rather than the utility on its own.
describe("#631 each QR scan-frame bracket strokes the side it is inset to", () => {
  const file = "components/modals/qr/qr-scanner-modal.tsx";

  it("pairs the inset side with the stroke side on all four brackets", () => {
    const brackets = readFileSync(join(root, file), "utf8")
      .split("\n")
      .map((text, index) => ({ line: index + 1, text }))
      .filter(({ text }) => {
        const cls = text.trim();
        return (
          cls.includes("absolute") &&
          /\b(?:start|end)-0\b/.test(cls) &&
          /\b(?:top|bottom)-0\b/.test(cls) &&
          /\bh-8 w-8\b/.test(cls)
        );
      });
    expect(brackets, "the four brackets of the scan frame").toHaveLength(4);
    const wrong = brackets
      .filter(({ text }) => {
        const expected = text.includes("start-0") ? "border-s-" : "border-e-";
        return text.match(/\bborder-[se]-/)?.[0] !== expected;
      })
      .map(({ line, text }) => `${file}:${line} ${text.trim().slice(0, 96)}`);
    expect(wrong).toEqual([]);
  });

  it("would catch the bracket that started this, so the pairing is not a tautology", () => {
    const brackets = [
      'className="absolute start-0 top-0 h-8 w-8 rounded-ss-lg border-s-[3px] border-t-[3px]"',
      'className="absolute end-0 top-0 h-8 w-8 rounded-se-lg border-r-[3px] border-t-[3px]"',
    ].map((text, index) => ({ line: index + 1, text }));
    const wrong = brackets
      .filter(({ text }) => {
        const expected = text.includes("start-0") ? "border-s-" : "border-e-";
        return text.match(/\bborder-[se]-/)?.[0] !== expected;
      })
      .map(({ line }) => `${file}:${line}`);
    expect(wrong).toEqual([`${file}:2`]);
  });
});
