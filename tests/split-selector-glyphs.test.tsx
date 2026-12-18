// @vitest-environment jsdom
// Stage 4 monochrome, the follow-up to #347. The Split Between row carried four saturated emoji -
// ⚖️ 💰 📊 🎯 - which were the loudest colour left in the expense dialog once the category chips
// went neutral, and emoji do not follow the theme, the font weight or the RTL direction.
//
// The assertions are about what renders: no emoji anywhere in the row, one svg per split type, and
// the labels still there so the row still says what each option does.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { SplitTypeSelector } from "@/app/[locale]/dashboard/groups/[id]/_components/split-selector";

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string) => key,
}));

const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;

function renderSelector() {
  return render(
    <SplitTypeSelector
      splitType="equal"
      onSplitTypeChange={() => {}}
      members={[
        { id: "u1", user_id: "u1", display_name: "A", username: "a", avatar_url: null },
        { id: "u2", user_id: "u2", display_name: "B", username: "b", avatar_url: null },
      ] as never}
      totalAmount={12}
      allocations={new Map()}
      onAllocationChange={() => {}}
      selectedMembers={new Set(["u1", "u2"])}
      onSelectedMembersChange={() => {}}
      onComputedSplitsChange={() => {}}
      currency="USD"
    />
  );
}

afterEach(cleanup);

describe("the split type row is monochrome", () => {
  it("renders no emoji in the split type row", () => {
    // Scoped to the four split-type buttons on purpose: the component also draws a "✓" status tick
    // next to a valid allocation further down, and a test that failed on that would be asserting
    // about a different element than the one this change is about.
    const { container } = renderSelector();
    const buttons = Array.from(container.querySelectorAll("button")).slice(0, 4);
    expect(buttons).toHaveLength(4);
    for (const button of buttons) {
      expect(button.textContent ?? "").not.toMatch(EMOJI);
    }
  });

  it("renders a glyph per split type, drawn in the current colour", () => {
    const { container } = renderSelector();
    const buttons = container.querySelectorAll("button");
    expect(buttons.length).toBeGreaterThanOrEqual(4);
    for (const button of Array.from(buttons).slice(0, 4)) {
      const svg = button.querySelector("svg");
      expect(svg, "each split type needs its own glyph").toBeTruthy();
      // No inline colour: the glyph follows the chip, which is what makes it monochrome.
      expect((svg as unknown as SVGElement).getAttribute("style")).toBeNull();
    }
  });

  it("keeps the labels, so the row still says what each option does", () => {
    renderSelector();
    for (const label of ["equal", "exact", "percent", "shares"]) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
  });

  // #348 review: the glyph and the label must not touch. JSX drops whitespace containing a newline,
  // so the emoji's literal space did not survive the swap to a component - the chip rendered as
  // `<svg/>equal`. This drives the fix that was actually needed: the row is a flex container with a
  // gap, and the label is its own element, so there is a gap even if the CSS gap is ever removed by
  // a class change, and the assertion fails if the structure regresses.
  it("separates the glyph from the label instead of running them together", () => {
    const { container } = renderSelector();
    for (const button of Array.from(container.querySelectorAll("button")).slice(0, 4)) {
      const classes = button.className;
      expect(classes, "the chip must lay out as a flex row").toContain("inline-flex");
      expect(classes, "the glyph and the label need a gap between them").toContain("gap-1");
      expect(classes, "the glyph must be centred against the word, not on its baseline").toContain(
        "items-center"
      );
      const label = button.querySelector("span");
      expect(label, "the label must be its own element").toBeTruthy();
      expect(label?.textContent).toBeTruthy();
    }
  });

  // This one is a guard on the rendered output rather than on my code: lucide marks its icons
  // `aria-hidden` by default, so removing the attribute from the JSX does not fail it. It is here so
  // that a future icon set which does not default to decorative still gets caught — a screen reader
  // reading "graphic, scale, equal" for one button would be worse than the emoji were.
  it("keeps the glyphs decorative, so a screen reader reads the label once", () => {
    const { container } = renderSelector();
    for (const svg of Array.from(container.querySelectorAll("button svg"))) {
      expect(svg.getAttribute("aria-hidden")).toBe("true");
    }
  });
});
