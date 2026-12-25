// @vitest-environment node
// #648 - the create-group card carries two decorative circles positioned outside its own box
// (`-end-20 -top-20` and `-bottom-16 -start-16`). With `overflow-hidden` those circles made the card
// a scroll container: measured in Chrome at the card's real width, `scrollWidth` 700 against
// `clientWidth` 620, and `scrollLeft` could be set to 80 - which is what the browser does when it
// reveals a focused field, sliding the whole card sideways. `overflow-clip` clips the same pixels
// without creating a scroll container, so the same assignment leaves `scrollLeft` at 0.
//
// jsdom applies no layout, so this file pins the class contract and the browser measurement carries
// the behaviour; a source assertion is what catches the class coming back.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = readFileSync(
  new URL("../app/[locale]/dashboard/groups/new/page.tsx", import.meta.url),
  "utf8"
);

/** The card element itself, as it appears in the page. */
const card = page.split("\n").find((line) => line.includes("rounded-3xl") && line.includes("relative"));

describe("#648 the create-group card clips instead of scrolling", () => {
  it("carries overflow-clip on the card", () => {
    expect(card, "the card element is not in the page").toBeDefined();
    expect(card).toContain("overflow-clip");
  });

  it("does not carry overflow-hidden on the card", () => {
    expect(card).not.toContain("overflow-hidden");
  });

  it("still renders both decorative circles that overflow it", () => {
    expect(page).toContain("absolute -end-20 -top-20 h-56 w-56 rounded-full");
    expect(page).toContain("absolute -bottom-16 -start-16 h-40 w-40 rounded-full");
  });
});
