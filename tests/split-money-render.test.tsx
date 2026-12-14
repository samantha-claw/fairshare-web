// @vitest-environment jsdom
// #182 — the helper test pins the formatters, but it cannot tell whether the component uses them:
// reverting a call site to `${currency}${x.toFixed(2)}` left it green. This renders the selector and
// asserts the text on screen, in both catalogs, and it deliberately uses amounts that break
// arithmetic: a third of a total, a float sum, and a currency with no minor units.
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
      actual.createTranslator({
        locale: state.locale,
        messages: load(state.locale),
        namespace,
      }),
  };
});

vi.mock("@/components/ui/avatar", () => ({
  Avatar: ({ name }: { name?: string }) => <span>{name}</span>,
}));

import { SplitTypeSelector } from "@/app/[locale]/dashboard/groups/[id]/_components/split-selector";
import { formatMoney } from "@/lib/money";
import en from "../messages/en.json";
import ar from "../messages/ar.json";

const CATALOGS = { en, ar } as const;
type Locale = keyof typeof CATALOGS;

const THREE = [
  { id: "u1", username: "a", display_name: "A" },
  { id: "u2", username: "b", display_name: "B" },
  { id: "u3", username: "c", display_name: "C" },
];
const TWO = THREE.slice(0, 2);

function renderSelector(opts: {
  locale: Locale;
  total: number;
  currency: string;
  members: typeof THREE;
  splitType?: "equal" | "exact";
  allocations?: Map<string, number>;
}) {
  state.locale = opts.locale;
  return render(
    <SplitTypeSelector
      splitType={opts.splitType ?? "equal"}
      onSplitTypeChange={() => {}}
      members={opts.members}
      totalAmount={opts.total}
      allocations={opts.allocations ?? new Map()}
      onAllocationChange={() => {}}
      selectedMembers={new Set(opts.members.map((m) => m.id))}
      onSelectedMembersChange={() => {}}
      currency={opts.currency}
    />
  );
}

const text = () => document.body.textContent ?? "";

afterEach(cleanup);

describe("#182 the split selector renders money through the formatter", () => {
  it("shows the per-person amount formatted, not a currency code glued to toFixed output", () => {
    renderSelector({ locale: "ar", total: 100, currency: "EUR", members: TWO });

    const formatted = formatMoney(5000, "EUR", "ar");
    expect(text()).toContain(`${formatted}/${ar.splitSelector.perPerson}`);
    expect(text()).not.toMatch(/EUR ?50\.00/);
  });
});

describe("#182 an uneven split does not claim one per-person figure", () => {
  it.each(["en", "ar"] as Locale[])(
    "says the split is uneven in %s, and the rows carry the remainder",
    (locale) => {
      renderSelector({ locale, total: 100, currency: "EUR", members: THREE });

      // The rows: the remainder in the last place goes to one member.
      const largest = formatMoney(3334, "EUR", locale);
      const smallest = formatMoney(3333, "EUR", locale);
      expect(text()).toContain(largest);
      expect(text()).toContain(smallest);
      // The hint must not tell everyone the same figure, and it must not make them do the
      // arithmetic either: it states the range the rows already show, built from those two amounts.
      const template = CATALOGS[locale].splitSelector.unevenSplitRange;
      const expected = template
        .replace("{min}", smallest)
        .replace("{max}", largest);
      expect(text()).toContain(expected);
      expect(text()).not.toContain(`${formatMoney(5000, "EUR", locale)}/${CATALOGS[locale].splitSelector.perPerson}`);
    }
  );

  it("still says the per-person figure when the shares are equal", () => {
    renderSelector({ locale: "en", total: 100, currency: "EUR", members: TWO });

    expect(text()).toContain(`${formatMoney(5000, "EUR", "en")}/${en.splitSelector.perPerson}`);
    // "each" only appears in the range wording, so its absence proves the range is not shown.
    expect(text()).not.toContain("each");
  });
});

describe("#182 amounts that do not divide evenly", () => {
  it("renders a float sum that is not a decimal without throwing", () => {
    renderSelector({
      locale: "en",
      total: 30.3,
      currency: "EUR",
      members: TWO,
      splitType: "exact",
      allocations: new Map([
        ["u1", 10.1],
        ["u2", 20.2],
      ]),
    });

    // 10.10 + 20.20 is 30.299999999999997 in binary, and the difference from 30.30 is not a decimal.
    expect(text()).toContain("€");
  });

  it("renders a zero-decimal currency without throwing", () => {
    // Display only: what this case checks is that a currency with no minor units formats at all. The
    // allocation itself still rounds in hundredths whatever the currency, which is #243.
    renderSelector({ locale: "en", total: 100, currency: "JPY", members: THREE });

    expect(text()).toContain("¥");
    expect(text()).not.toContain(".00");
  });
});
