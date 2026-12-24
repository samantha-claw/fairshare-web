// @vitest-environment jsdom
// #573: the search field's inline-end padding follows the clear control, because the control only
// renders while there is a query. The padding and the control are driven by the same state, so the
// pair cannot disagree - but nothing asserted that until now, and DB's review was right that the
// ternary could be inverted (`searchQuery ? "pe-3" : "pe-8"`) with every check still green.
//
// The assertion is on the rendered class rather than on the source, so it fails whichever way the
// ternary is flipped: the empty field must not carry the room the control needs, and the populated
// field must.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));
vi.mock("@/i18n/navigation", () => ({ Link: "a", useRouter: () => ({ push: vi.fn() }), usePathname: () => "/" }));

import { ExpenseFilters } from "@/components/ui/expense-filters";

afterEach(cleanup);

const profile = { full_name: "Sam", username: "sam", display_name: "Sam", avatar_url: "" };
const expense = {
  id: "e1", name: "Expense food", amount: 12.5, created_at: "2026-12-12T12:00:00Z", paid_by: "b",
  category: "food", profiles: profile, expense_splits: [],
};

function renderFilters() {
  const view = render(<ExpenseFilters expenses={[expense] as never} currentUserId="a" onFilteredChange={() => {}} />);
  return { view, input: view.container.querySelector("input") as HTMLInputElement };
}

/** The clear control is the only button inside the search field's own wrapper. */
const clearControl = (view: ReturnType<typeof render>) =>
  view.container.querySelector('button[aria-label="clearSearch"]');

describe("#573 the search field's end padding follows the clear control", () => {
  it("keeps the empty field at 12px, with no control to make room for", () => {
    const { view, input } = renderFilters();

    expect(clearControl(view)).toBeNull();
    expect(input.className).toContain("pe-3");
    expect(input.className).not.toContain("pe-8");
  });

  it("gives the populated field the room the control needs", () => {
    const { view, input } = renderFilters();

    fireEvent.change(input, { target: { value: "coffee" } });

    expect(clearControl(view)).not.toBeNull();
    expect(input.className).toContain("pe-8");
    expect(input.className).not.toContain("pe-3");
  });

  it("gives the room back when the control goes away", () => {
    const { view, input } = renderFilters();

    fireEvent.change(input, { target: { value: "coffee" } });
    fireEvent.change(input, { target: { value: "" } });

    expect(clearControl(view)).toBeNull();
    expect(input.className).toContain("pe-3");
    expect(input.className).not.toContain("pe-8");
  });
});
