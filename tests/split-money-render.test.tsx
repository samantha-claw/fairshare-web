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
