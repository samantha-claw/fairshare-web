// @vitest-environment jsdom
// #291: the per-person field in an exact split read `parseFloat(raw)`, so `12abc` became 12 and
// `1,50` - the comma decimal this app's Arabic users type - became 1. Either one silently became the
// split that got saved, because this field is the split rather than a value that is re-validated.
// These tests type into the row and read back what the selector told its parent.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";

const state = vi.hoisted(() => ({ locale: "en" }));

vi.mock("next-intl", async () => {
  const actual = await vi.importActual<typeof import("next-intl")>("next-intl");
  const { readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");
  const load = (locale: string) =>
    JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8"));
  return {
    useLocale: () => state.locale,
    useTranslations: (namespace?: string) =>
      actual.createTranslator({ locale: state.locale, messages: load(state.locale), namespace }),
  };
});

vi.mock("@/components/ui/avatar", () => ({
  Avatar: ({ name }: { name?: string }) => <span>{name}</span>,
}));

import { SplitTypeSelector } from "@/app/[locale]/dashboard/groups/[id]/_components/split-selector";

const MEMBERS = [
  { id: "u1", username: "kli", display_name: "Kli" },
  { id: "u2", username: "sam", display_name: "Sam" },
];

function renderSelector(splitType: "exact" | "shares" | "percentage" = "exact", currency = "USD") {
  const onAllocationChange = vi.fn();
  const utils = render(
    <SplitTypeSelector
      splitType={splitType}
      onSplitTypeChange={() => {}}
      members={MEMBERS}
      totalAmount={30}
      allocations={new Map()}
      onAllocationChange={onAllocationChange}
      selectedMembers={new Set()}
      onSelectedMembersChange={() => {}}
      currency={currency}
    />
  );
  const inputs = utils.container.querySelectorAll("input");
  return { onAllocationChange, first: inputs[0] as HTMLInputElement, container: utils.container };
}

afterEach(cleanup);

describe("#291 the per-person amount field reads the whole string or refuses it", () => {
  it("reads a comma decimal as a decimal, not as a truncation", () => {
    const { onAllocationChange, first } = renderSelector();
    fireEvent.change(first, { target: { value: "1,50" } });

    expect(onAllocationChange).toHaveBeenCalledWith("u1", 1.5);
  });

  it("refuses trailing junk instead of stopping at it", () => {
    const { onAllocationChange, first, container } = renderSelector();
    fireEvent.change(first, { target: { value: "12abc" } });

    expect(onAllocationChange).not.toHaveBeenCalled();
    expect(container.textContent).toContain("That value was not saved");
  });

  it("keeps the typed text, so the field shows what the user typed rather than a guess", () => {
    const { first } = renderSelector();
    fireEvent.change(first, { target: { value: "12abc" } });
    expect(first.value).toBe("12abc");
  });

  it("accepts a plain amount and says nothing", () => {
    const { onAllocationChange, first, container } = renderSelector();
    fireEvent.change(first, { target: { value: "12.34" } });

    expect(onAllocationChange).toHaveBeenCalledWith("u1", 12.34);
    expect(container.textContent).not.toContain("That value was not saved");
  });

  it("clears a refused row once the value parses", () => {
    const { first, container } = renderSelector();
    fireEvent.change(first, { target: { value: "12abc" } });
    expect(container.textContent).toContain("That value was not saved");

    fireEvent.change(first, { target: { value: "12" } });
    expect(container.textContent).not.toContain("That value was not saved");
  });

  it("refuses a fractional share count, which is not a number of shares", () => {
    const { onAllocationChange, first, container } = renderSelector("shares");
    fireEvent.change(first, { target: { value: "2.5" } });

    expect(onAllocationChange).not.toHaveBeenCalled();
    expect(container.textContent).toContain("That value was not saved");
  });

  it("says the same thing in Arabic", () => {
    state.locale = "ar";
    const { first, container } = renderSelector();
    fireEvent.change(first, { target: { value: "12abc" } });

    expect(container.textContent).toContain("لم يُحفظ هذا الإدخال");
    state.locale = "en";
  });
});

// #299: a per-person row is money only in an exact split. In a percentage split it is a percentage and
// in a shares split it is a count, so the currency's exponent must not be applied to either - capping a
// percentage at a yen group's zero decimals would refuse "12.5" percent, which is a real split.
describe("#299 an exact row takes the currency's precision, and a percentage does not", () => {
  it("refuses a fractional yen in an exact split", () => {
    const { onAllocationChange, first } = renderSelector("exact", "JPY");
    fireEvent.change(first, { target: { value: "100.5" } });
    expect(onAllocationChange).not.toHaveBeenCalled();
  });

  it("accepts a whole yen in an exact split", () => {
    const { onAllocationChange, first } = renderSelector("exact", "JPY");
    fireEvent.change(first, { target: { value: "100" } });
    expect(onAllocationChange).toHaveBeenCalledWith("u1", 100);
  });

  it("still accepts a fractional percentage in a yen group", () => {
    const { onAllocationChange, first } = renderSelector("percentage", "JPY");
    fireEvent.change(first, { target: { value: "12.5" } });
    expect(onAllocationChange).toHaveBeenCalledWith("u1", 12.5);
  });

  it("leaves a two-decimal currency alone in an exact split", () => {
    const { onAllocationChange, first } = renderSelector("exact", "USD");
    fireEvent.change(first, { target: { value: "100.50" } });
    expect(onAllocationChange).toHaveBeenCalledWith("u1", 100.5);
  });
});
