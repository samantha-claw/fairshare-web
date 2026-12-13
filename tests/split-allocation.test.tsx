// @vitest-environment jsdom
// #243 — the preview used to allocate in hardcoded hundredths and give the leftover minor unit to the
// first member selected, while the server allocated in the currency's minor units and gave it to the
// lowest user id. The first test selects members out of id order, which is the case where the two
// rules disagree; the second and third cover the currency's exponent.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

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
import { formatMoney } from "@/lib/money";

// Member rows render in `members` order, so the position of an amount in the text says whose row it
// is on. Kli is u1, Sam u2, Nour u3.
const MEMBERS = [
  { id: "u1", username: "kli", display_name: "Kli" },
  { id: "u2", username: "sam", display_name: "Sam" },
  { id: "u3", username: "nour", display_name: "Nour" },
];

function renderSelector(opts: {
  selected: string[];
  total: number;
  currency: string;
  splitType?: "equal" | "percentage";
  allocations?: Map<string, number>;
}) {
  state.locale = "en";
  return render(
    <SplitTypeSelector
      splitType={opts.splitType ?? "equal"}
      onSplitTypeChange={() => {}}
      members={MEMBERS}
      totalAmount={opts.total}
      allocations={opts.allocations ?? new Map()}
      onAllocationChange={() => {}}
      selectedMembers={new Set(opts.selected)}
      onSelectedMembersChange={() => {}}
      currency={opts.currency}
    />
  );
}

const text = () => document.body.textContent ?? "";

afterEach(cleanup);

describe("#243 the preview allocates the way the server does", () => {
  it("gives the leftover minor unit to the lowest user id, not the first member selected", () => {
    // Selected Nour first, then Kli, then Sam: the old rule put the extra cent on Nour.
    renderSelector({ selected: ["u3", "u1", "u2"], total: 100, currency: "EUR" });

    const extra = formatMoney(3334, "EUR", "en");
    const base = formatMoney(3333, "EUR", "en");
    // Slice the text per row, because the hint above the rows also contains both amounts.
    const all = text();
    const kli = all.slice(all.indexOf("Kli"), all.indexOf("Sam"));
    const sam = all.slice(all.indexOf("Sam"), all.indexOf("Nour"));
    const nour = all.slice(all.indexOf("Nour"));
    expect(kli).toContain(extra);
    expect(sam).toContain(base);
    expect(nour).toContain(base);
  });

  it("allocates whole units for a zero-decimal currency, and the rows sum to the total", () => {
    renderSelector({ selected: ["u1", "u2", "u3"], total: 100, currency: "JPY" });

    // 100 yen across three: 34 / 33 / 33, never fractional yen.
    expect(text()).toContain(formatMoney(34, "JPY", "en"));
    expect(text()).not.toContain("33.33");
    expect(text()).toContain(formatMoney(100, "JPY", "en"));
  });

  it("allocates percentages through the same allocator, so they sum to the total exactly", () => {
    renderSelector({
      selected: ["u1", "u2", "u3"],
      total: 100,
      currency: "EUR",
      splitType: "percentage",
      allocations: new Map([
        ["u1", 33.33],
        ["u2", 33.33],
        ["u3", 33.34],
      ]),
    });

    // 33.33 + 33.33 + 33.34 is 100.00 exactly once the remainder is allocated rather than floored.
    expect(text()).toContain(formatMoney(10000, "EUR", "en"));
    expect(text()).not.toContain(formatMoney(9999, "EUR", "en"));
  });
});
