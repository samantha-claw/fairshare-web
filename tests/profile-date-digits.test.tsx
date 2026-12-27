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

  it("stays inside that screen: the other ar-SA call sites and money formatting are untouched", () => {
    // LEAD's ruling was explicit that the app-wide convention stays open and #181 touches no money
    // formatting. These still format with ar-SA and still do, which is the point.
    expect(read("app/[locale]/dashboard/_components/groups-bento-grid.tsx")).toContain('"ar-SA"');
    expect(read("app/[locale]/dashboard/_components/overview-widget.tsx")).toContain('"ar-SA"');

    const money = read("lib/money.ts");
    expect(money).toContain("en-US");
    expect(money).not.toContain("ar-SA");
  });
});
