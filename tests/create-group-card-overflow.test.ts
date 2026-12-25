// @vitest-environment node
// #648 - the create-group card carries two decorative circles positioned outside its own box
// (`-end-20 -top-20` and `-bottom-16 -start-16`). With `overflow-hidden` those circles made the card
// a scroll container: measured in Chrome, `scrollWidth` 702 against `clientWidth` 622 at 1280, and
// `scrollLeft` could be set to 80 - which is what the browser does when it reveals a focused field,
// sliding the whole card sideways. `overflow-clip` clips the same pixels without creating a scroll
// container, so the same assignment leaves `scrollLeft` at 0.
//
// THE FIGURES ARE 702/622, AND AN EARLIER DRAFT OF THIS HEADER SAID 700/620. The 2px is the
// harness's own card box, not the app: the harness measures its element with its own border and
// content-box accounting where the deployed DOM measures the app's. Same 80px of overflow and the
// same conclusion, so this is a correction to the note and not a finding. The deployed figures live
// at `app/[locale]/dashboard/groups/new/page.tsx` in the #648 comment on the card, and those are the
// ones to trust if the two ever disagree again.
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
