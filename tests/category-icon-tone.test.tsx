// @vitest-environment jsdom
// AGENTS.md sets the design rule "Monochrome". The expense dialog's category picker was the least
// monochrome surface in the app: ten saturated hues in a two-row grid, where the colour told the
// reader nothing the glyph did not already say.
//
// The hue is not removed everywhere on purpose. The dashboard pie and the analysis bars use the same
// hue per category, so colour there is data: it is what matches a slice to a legend. `tone="inherit"`
// is the opt-in for the places where colour is decoration, and this pins both halves so neither side
// drifts into the other.
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { CategoryIcon, CATEGORY_COLORS } from "@/components/ui/category-icon";

function hexToRgb(hex: string): string {
  const value = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16));
  return `rgb(${r}, ${g}, ${b})`;
}

function svgOf(container: HTMLElement): SVGElement {
  const svg = container.querySelector("svg");
  if (!svg) throw new Error("CategoryIcon rendered no svg");
  return svg as unknown as SVGElement;
}

describe("category icon colour", () => {
  it("keeps the category hue by default, because charts depend on it", () => {
    const { container } = render(<CategoryIcon category="food" />);
    const svg = svgOf(container);
    // The browser normalises the hex to rgb; compare in that form so the assertion is about the
    // colour, not about which notation the DOM happens to keep.
    expect(svg.style.color).toBe(hexToRgb(CATEGORY_COLORS.food));
  });

  it("drops the hue when told to inherit, so the chip decides the colour", () => {
    const { container } = render(<CategoryIcon category="food" tone="inherit" />);
    const svg = svgOf(container);
    expect(svg.style.color).toBe("");
    expect(svg.getAttribute("style") ?? "").not.toContain(CATEGORY_COLORS.food);
  });

  it("still shows a different glyph per category when the hue is gone", () => {
    // Monochrome must not mean indistinguishable: the glyph is what carries the meaning now.
    const food = render(<CategoryIcon category="food" tone="inherit" />).container.innerHTML;
    const transport = render(<CategoryIcon category="transport" tone="inherit" />).container.innerHTML;
    expect(food).not.toBe(transport);
  });

  it("uses a neutral background instead of a tinted one in the inherit tone", () => {
    const { container } = render(<CategoryIcon category="food" tone="inherit" showBackground />);
    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.style.backgroundColor).toBe("");
    expect(wrapper.className).toContain("bg-surface-2");
  });

  it("keeps the tinted background for the category tone", () => {
    const { container } = render(<CategoryIcon category="food" showBackground />);
    const wrapper = container.firstElementChild as HTMLElement;
    // The tint is the same hue at 15% alpha (`${color}15` in the component), which the DOM keeps as
    // rgba, so the assertion is on the hue rather than on the alpha notation.
    expect(wrapper.getAttribute("style")).toContain("249, 115, 22");
  });
});
