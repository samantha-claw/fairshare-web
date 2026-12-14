// @vitest-environment node
// #199 - the landing page arrows were fixed in #185 and the auth screens already had the flip. The
// dashboard overview kept three right-pointing arrows without it, so on /ar they pointed away from
// the reading direction. This pins every arrow in that widget, and keeps the file named so a move
// cannot quietly drop the check.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const file = "app/[locale]/dashboard/_components/overview-widget.tsx";
const source = readFileSync(resolve(process.cwd(), file), "utf8");
const ARROW_JSX = /<(ArrowRight|ChevronRight|ArrowLeft|ChevronLeft)\b[^>]*\/>/g;

describe("#199 dashboard arrows in Arabic", () => {
  it("gives every arrow in the overview widget an RTL flip", () => {
    const arrows = [...source.matchAll(ARROW_JSX)].map((match) => match[0]);
    expect(arrows.length).toBeGreaterThanOrEqual(3);
    expect(arrows.filter((arrow) => !arrow.includes("rtl:rotate-180"))).toEqual([]);
  });

  it("keeps the widget reachable from the dashboard overview page", () => {
    const page = readFileSync(resolve(process.cwd(), "app/[locale]/dashboard/page.tsx"), "utf8");
    expect(page).toContain("OverviewWidget");
  });
});
