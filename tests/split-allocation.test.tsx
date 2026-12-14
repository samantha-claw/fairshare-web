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
      // Three equal thirds: 33.33 each, which sums to 99.99. This is the fixture that tells the two
      // rules apart - the old one floored every row and left a cent unallocated, the new one puts it
      // on the lowest id.
      allocations: new Map([
        ["u1", 33.33],
        ["u2", 33.33],
        ["u3", 33.33],
      ]),
    });

    // 33.33 + 33.33 + 33.34 is 100.00 exactly once the remainder is allocated rather than floored.
    expect(text()).toContain(formatMoney(10000, "EUR", "en"));
    expect(text()).not.toContain(formatMoney(9999, "EUR", "en"));
  });
});

// The invariant this PR exists to establish: for the same inputs, what the preview submits and what
// the server computes must be the same allocation. Asserting the rendered rows proves the preview is
// right; only this proves the two agree, which is what stops them drifting apart again with both
// test files green.
import { planSplit } from "@/lib/split-plan";
import type { ComputedSplit } from "@/app/[locale]/dashboard/groups/[id]/_components/split-selector";

function previewFor(opts: {
  selected: string[];
  total: number;
  currency: string;
  splitType?: "equal" | "percentage";
  allocations?: Map<string, number>;
}) {
  let submitted: ComputedSplit[] = [];
  state.locale = "en";
  render(
    <SplitTypeSelector
      splitType={opts.splitType ?? "equal"}
      onSplitTypeChange={() => {}}
      members={MEMBERS}
      totalAmount={opts.total}
      allocations={opts.allocations ?? new Map()}
      onAllocationChange={() => {}}
      selectedMembers={new Set(opts.selected)}
      onSelectedMembersChange={() => {}}
      onComputedSplitsChange={(splits) => {
        submitted = splits;
      }}
      currency={opts.currency}
    />
  );
  return submitted;
}

function serverFor(opts: {
  total: number;
  currency: string;
  splitType: "equal" | "percentage";
  participants: { userId: string; weight: number }[];
}) {
  const plan = planSplit({
    currency: opts.currency,
    amount: String(opts.total),
    splitType: opts.splitType,
    participants: opts.participants,
  });
  expect(plan.ok, plan.ok ? "" : plan.message).toBe(true);
  if (!plan.ok) return new Map<string, string>();
  return new Map(plan.splits.map((split) => [split.userId, split.amount]));
}

describe("#243 the preview and the server plan agree", () => {
  it("on an equal split selected out of id order", () => {
    const preview = previewFor({ selected: ["u3", "u1", "u2"], total: 100, currency: "EUR" });
    const server = serverFor({
      total: 100,
      currency: "EUR",
      splitType: "equal",
      participants: preview.map((p) => ({ userId: p.userId, weight: 1 })),
    });

    expect(preview.length).toBe(3);
    for (const split of preview) {
      expect(server.get(split.userId), split.userId).toBe(split.amount.toFixed(2));
    }
  });

  it("on a zero-decimal currency", () => {
    const preview = previewFor({ selected: ["u1", "u2", "u3"], total: 100, currency: "JPY" });
    const server = serverFor({
      total: 100,
      currency: "JPY",
      splitType: "equal",
      participants: preview.map((p) => ({ userId: p.userId, weight: 1 })),
    });

    expect(preview.length).toBe(3);
    for (const split of preview) {
      expect(server.get(split.userId), split.userId).toBe(String(split.amount));
    }
  });

  it("on percentages that do not divide evenly", () => {
    const allocations = new Map([
      ["u1", 33.33],
      ["u2", 33.33],
      ["u3", 33.33],
    ]);
    const preview = previewFor({
      selected: ["u1", "u2", "u3"],
      total: 100,
      currency: "EUR",
      splitType: "percentage",
      allocations,
    });
    const server = serverFor({
      total: 100,
      currency: "EUR",
      splitType: "percentage",
      // planSplit takes percentages here and converts to basis points itself.
      participants: preview.map((p) => ({ userId: p.userId, weight: p.percentage })),
    });

    expect(preview.length).toBe(3);
    for (const split of preview) {
      expect(server.get(split.userId), split.userId).toBe(split.amount.toFixed(2));
    }
  });

  it("on a total smaller than the participant count", () => {
    // Two cents across three: the preview submits the two who carry a cent, and the server agrees.
    const preview = previewFor({ selected: ["u3", "u2", "u1"], total: 0.02, currency: "USD" });
    const server = serverFor({
      total: 0.02,
      currency: "USD",
      splitType: "equal",
      participants: preview.map((p) => ({ userId: p.userId, weight: 1 })),
    });

    expect(preview.length).toBe(2);
    for (const split of preview) {
      expect(server.get(split.userId), split.userId).toBe(split.amount.toFixed(2));
    }
    // And it no longer depends on who was clicked first: the lowest ids carry the cents.
    expect(preview.map((p) => p.userId).sort()).toEqual(["u1", "u2"]);
  });
});
