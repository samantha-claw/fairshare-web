// @vitest-environment jsdom
// #182 — the helper test above pins the formatters, but it cannot tell whether the component uses
// them: reverting one message back to `${currency}${x.toFixed(2)}` left it green. This renders the
// selector and asserts the text on screen, which is the only thing that catches that.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useLocale: () => "ar",
  useTranslations: () => (key: string) => key,
}));

vi.mock("@/components/ui/avatar", () => ({
  Avatar: ({ name }: { name?: string }) => <span>{name}</span>,
}));

import { SplitTypeSelector } from "@/app/[locale]/dashboard/groups/[id]/_components/split-selector";
import { formatMoney, toMinorUnits } from "@/lib/money";

const MEMBERS = [
  { id: "u1", username: "kli", display_name: "Kli" },
  { id: "u2", username: "sam", display_name: "Sam" },
];

function renderEqual() {
  return render(
    <SplitTypeSelector
      splitType="equal"
      onSplitTypeChange={() => {}}
      members={MEMBERS}
      totalAmount={100}
      allocations={new Map()}
      onAllocationChange={() => {}}
      selectedMembers={new Set(["u1", "u2"])}
      onSelectedMembersChange={() => {}}
      currency="EUR"
    />
  );
}

afterEach(cleanup);

describe("#182 the split selector renders money through the formatter", () => {
  it("shows the per-person amount formatted, not a currency code glued to toFixed output", () => {
    renderEqual();

    // The message is assembled across elements, so the assertion is on the rendered text.
    const text = document.body.textContent ?? "";
    const formatted = formatMoney(toMinorUnits(50, "EUR"), "EUR", "ar");
    expect(text).toContain(formatted);
    expect(text).toContain("perPerson");
    // The old shape: the currency prop glued to a two-decimal string.
    expect(text).not.toMatch(/EUR ?50\.00/);
  });

  it("shows each member's share formatted", () => {
    renderEqual();

    const perMember = formatMoney(toMinorUnits(50, "EUR"), "EUR", "ar");
    const text = document.body.textContent ?? "";
    // Both members' rows show it, so it appears more than once.
    expect(text.split(perMember).length - 1).toBeGreaterThan(1);
  });
});

// The cases that break arithmetic, not the ones that are convenient to assert. All three of these
// threw during render before the amount was rounded to the currency's exponent first: a third of 100,
// a float sum that is not a decimal, and a currency with no minor units.
describe("#182 amounts that do not divide evenly", () => {
  it("renders a third of an amount without throwing, and the hint matches the rows", () => {
    render(
      <SplitTypeSelector
        splitType="equal"
        onSplitTypeChange={() => {}}
        members={[
          { id: "u1", username: "a", display_name: "A" },
          { id: "u2", username: "b", display_name: "B" },
          { id: "u3", username: "c", display_name: "C" },
        ]}
        totalAmount={100}
        allocations={new Map()}
        onAllocationChange={() => {}}
        selectedMembers={new Set(["u1", "u2", "u3"])}
        onSelectedMembersChange={() => {}}
        currency="EUR"
      />
    );

    const text = document.body.textContent ?? "";
    // 100/3 is 33.33333..., which the parser refused. The hint and the rows agree on 33.33.
    expect(text).toContain(formatMoney(3333, "EUR", "ar"));
    expect(text).not.toContain("33.33333");
  });

  it("renders a float sum that is not a decimal without throwing", () => {
    render(
      <SplitTypeSelector
        splitType="exact"
        onSplitTypeChange={() => {}}
        members={[
          { id: "u1", username: "a", display_name: "A" },
          { id: "u2", username: "b", display_name: "B" },
        ]}
        totalAmount={30.3}
        allocations={new Map([["u1", 10.1], ["u2", 20.2]])}
        onAllocationChange={() => {}}
        selectedMembers={new Set(["u1", "u2"])}
        onSelectedMembersChange={() => {}}
        currency="EUR"
      />
    );

    // 10.10 + 20.20 is 30.299999999999997 in binary, and the difference from 30.30 is not a decimal.
    expect(document.body.textContent ?? "").toContain("€");
  });

  it("renders a zero-decimal currency with no minor units", () => {
    render(
      <SplitTypeSelector
        splitType="equal"
        onSplitTypeChange={() => {}}
        members={[
          { id: "u1", username: "a", display_name: "A" },
          { id: "u2", username: "b", display_name: "B" },
          { id: "u3", username: "c", display_name: "C" },
        ]}
        totalAmount={100}
        allocations={new Map()}
        onAllocationChange={() => {}}
        selectedMembers={new Set(["u1", "u2", "u3"])}
        onSelectedMembersChange={() => {}}
        currency="JPY"
      />
    );

    const text = document.body.textContent ?? "";
    expect(text).toContain("¥");
    // No decimals at all, which the old toFixed(2) could not do.
    expect(text).not.toContain(".00");
  });
});
