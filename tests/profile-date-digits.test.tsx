// @vitest-environment node
// #181, narrow form: the Arabic profile screen printed two different digit conventions side by side.
// The header formatted its join date with `ar-SA` (Arabic-Indic digits) while the info card on the
// same screen used the bare locale (Latin digits). These pin the reason, the fix, and the fact that
// nothing outside that one screen was touched.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const ARABIC_INDIC = /[٠-٩]/;
const JOINED = new Date("2026-03-05T12:00:00Z");
const HEADER_OPTIONS = { month: "long", year: "numeric" } as const;

describe("#181 the two dates on the Arabic profile screen", () => {
  it("documents why the header had to change: ar-SA and ar print different digits", () => {
    const saudi = JOINED.toLocaleDateString("ar-SA", HEADER_OPTIONS);
    const plain = JOINED.toLocaleDateString("ar", HEADER_OPTIONS);

    expect(saudi).toMatch(ARABIC_INDIC);
    expect(plain).not.toMatch(ARABIC_INDIC);
    // Same date, same month name, different digits: the defect was the convention, not the value.
    expect(saudi).not.toBe(plain);
  });

  it("formats the join date with the same locale the rest of the screen uses", () => {
    // #661: the identity header and the info card are one component now, so there is one date on the
    // screen and one formatting call. The assertion is the same one it always was: the locale, not a
    // hard-coded ar-SA.
    const card = read("app/[locale]/dashboard/profile/_components/profile-info-card.tsx");

    expect(card).not.toContain("ar-SA");
    expect(card).toContain("toLocaleDateString(locale,");
  });

  it("is now the whole app: no surface asks for Arabic-Indic digits, and money is unchanged", () => {
    // This case used to pin the opposite - that the other ar-SA call sites were untouched - while the
    // app-wide convention was still open. The ruling is Latin digits everywhere, so the same two files
    // are checked for the converted form instead. `tests/digits-latin-ar.test.ts` scans the whole tree;
    // these two are named here because they are the ones this case originally protected.
    for (const file of [
      "app/[locale]/dashboard/_components/groups-bento-grid.tsx",
      "app/[locale]/dashboard/_components/overview-widget.tsx",
    ]) {
      const source = read(file);
      expect(source, `${file} still asks for Arabic-Indic digits`).not.toContain('"ar-SA"');
      expect(source, `${file} does not use the shared locale`).toContain("ARABIC_LATIN_DIGITS");
    }

    // Money never went through ar-SA and still does not: `formatMoney` is Latin digits by construction.
    const money = read("lib/money.ts");
    expect(money).toContain("en-US");
    expect(money).not.toContain("ar-SA");
  });
});
