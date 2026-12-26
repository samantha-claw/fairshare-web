// @vitest-environment jsdom
// #575: a whitespace-only search lit the filter badge while the list stayed unfiltered.
//
// The box held one space, so the filter - which trims - matched everything, while the badge, the clear
// control, the padding reserved for it and the result line all read the raw string and said a filter
// was applied. One space is not a query; the fix is one trimmed value that every one of those reads,
// and these cases hold each of them to it.
//
// The badge case is the one the issue names, and it is asserted on what the reader sees rather than on
// the source, so removing the trim turns it red.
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
const expense = (id: string, name: string) => ({
  id, name, amount: 12.5, created_at: "2026-12-12T12:00:00Z", paid_by: "b",
  category: "food", profile, profiles: profile, expense_splits: [],
});

const EXPENSES = [expense("e1", "Pizza night"), expense("e2", "Taxi")];

function renderFilters() {
  const seen: string[][] = [];
  const view = render(
    <ExpenseFilters
      expenses={EXPENSES as never}
      currentUserId="a"
      onFilteredChange={(filtered) => seen.push(filtered.map((e) => e.id))}
    />
  );
  return { view, seen, input: view.container.querySelector("input") as HTMLInputElement };
}

/** The Filter button carries the `!` badge; nothing else in the component draws one. */
const filterButton = (view: ReturnType<typeof render>) =>
  view.container.querySelector('button[aria-label="filter"]') as HTMLButtonElement | null;
const hasBadge = (view: ReturnType<typeof render>) => /!/.test(filterButton(view)?.textContent ?? "");
const clearControl = (view: ReturnType<typeof render>) =>
  view.container.querySelector('button[aria-label="clearSearch"]');
/** The result line is the paragraph the component renders after the search row. */
const resultLine = (view: ReturnType<typeof render>) => view.container.querySelector("p");

describe("#575 a whitespace-only search is not a filter", () => {
  it("lights nothing and reserves nothing when the box holds only spaces", () => {
    const { view, input, seen } = renderFilters();

    fireEvent.change(input, { target: { value: "   " } });

    expect(hasBadge(view), "the badge claims a filter the list does not have").toBe(false);
    expect(clearControl(view), "a clear control for a query that is not there").toBeNull();
    expect(input.className, "the field reserves room for a control that is not rendered").toContain("pe-3");
    expect(resultLine(view), "the result line claims a filtered list").toBeNull();
    // And the list itself is untouched, which is what the badge used to contradict.
    expect(seen.at(-1)).toEqual(["e1", "e2"]);
  });

  it("still treats a real query as a filter", () => {
    const { view, input, seen } = renderFilters();

    fireEvent.change(input, { target: { value: "pizza" } });

    expect(hasBadge(view)).toBe(true);
    expect(clearControl(view)).not.toBeNull();
    expect(input.className).toContain("pe-8");
    expect(resultLine(view)).not.toBeNull();
    expect(seen.at(-1)).toEqual(["e1"]);
  });

  it("gives the room and the badge back when the spaces are deleted", () => {
    const { view, input } = renderFilters();

    fireEvent.change(input, { target: { value: "  " } });
    expect(hasBadge(view)).toBe(false);

    fireEvent.change(input, { target: { value: "pizza" } });
    expect(hasBadge(view)).toBe(true);

    fireEvent.change(input, { target: { value: "" } });
    expect(hasBadge(view)).toBe(false);
    expect(clearControl(view)).toBeNull();
  });

  it("searches the trimmed query, so a stray space around a word still matches", () => {
    // The filter used to test the trimmed value and then match with the raw one, so ` pizza ` filtered
    // and found nothing. Both now read the same value.
    const { input, seen } = renderFilters();

    fireEvent.change(input, { target: { value: " pizza " } });

    expect(seen.at(-1)).toEqual(["e1"]);
  });
});
