// @vitest-environment jsdom
// Stage 4 monochrome, following #347 and #348. The split badge on each expense row carried four
// saturated *light-mode* colour pairs (`bg-blue-50 text-blue-700`, emerald, purple, orange) on a dark
// interface, plus the same four emoji the split row used to have. It was the last place in the expense
// flow where colour was decoration rather than data.
//
// This renders the real component with a stubbed Supabase client, so the assertions are about the
// markup a user's browser receives rather than about a helper's return value.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string) => key,
}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));

const rows = [
  {
    id: "e1",
    name: "Taxi",
    amount: 7.5,
    currency: "USD",
    split_type: "exact",
    created_at: "2026-12-18T10:00:00Z",
    paid_by: "u1",
    profiles: { id: "u1", display_name: "A", full_name: null, username: "a", avatar_url: null },
    expense_splits: [],
  },
  {
    id: "e2",
    name: "Dinner",
    amount: 10,
    currency: "USD",
    split_type: "equal",
    created_at: "2026-12-18T10:00:00Z",
    paid_by: "u1",
    profiles: { id: "u1", display_name: "A", full_name: null, username: "a", avatar_url: null },
    expense_splits: [],
  },
];

vi.mock("@/lib/supabase/client", () => {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "or", "order", "limit", "range"]) chain[method] = () => chain;
  (chain as { then?: unknown }).then = (resolve: (value: unknown) => unknown) =>
    resolve({ data: rows, error: null, count: rows.length });
  return { createClient: () => ({ from: () => chain }) };
});

import { AllExpensesModal } from "@/app/[locale]/dashboard/groups/[id]/_components/all-expenses-modal";

const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;
const LIGHT_MODE_COLOUR = /\b(bg|text|ring)-(blue|emerald|purple|orange|green|red|amber|indigo|teal|pink)-\d{2,3}\b/;

/**
 * The badge is the only rounded-full pill in a row, so select on that rather than on text: a parent
 * span whose textContent happens to contain the label would otherwise match too, and its empty
 * className is what made the first run of this test fail for the wrong reason.
 */
function badgesOf(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll("span")).filter(
    (el) => el.className.includes("rounded-full") && /(exact|equal|percent|sharesLabel)/.test(el.textContent ?? "")
  );
}

async function renderModal() {
  const view = render(
    <AllExpensesModal
      isOpen
      onClose={() => {}}
      groupId="g1"
      currency="USD"
      currentUser="u1"
      isOwner={false}
      onEditExpense={() => {}}
      onDeleteExpense={() => {}}
    />
  );
  await screen.findByText("Taxi");
  return view;
}

beforeEach(() => {
  // Nothing to stub beyond the module mock above.
});

afterEach(cleanup);

describe("the split badge is monochrome", () => {
  it("carries no emoji", async () => {
    const { container } = await renderModal();
    const badges = badgesOf(container);
    expect(badges.length).toBeGreaterThan(0);
    for (const badge of badges) expect(badge.textContent ?? "").not.toMatch(EMOJI);
  });

  it("uses the theme's neutral tokens instead of light-mode colour pairs", async () => {
    const { container } = await renderModal();
    const badges = badgesOf(container);
    for (const badge of badges) {
      expect(badge.className).toMatch(/bg-surface-2/);
      expect(badge.className).toMatch(/text-text-secondary/);
      expect(badge.className, `saturated colour left on: ${badge.className}`).not.toMatch(
        LIGHT_MODE_COLOUR
      );
    }
  });

  it("still draws a glyph and a label, so the two types stay distinguishable", async () => {
    const { container } = await renderModal();
    const badges = badgesOf(container);
    expect(badges.length).toBeGreaterThanOrEqual(2);
    for (const badge of badges) {
      expect(badge.querySelector("svg"), "each badge needs a glyph").toBeTruthy();
      expect(badge.querySelector("span")?.textContent).toBeTruthy();
    }
    // The two rows carry different split types, so their glyphs must differ.
    const glyphs = badges.map((b) => b.querySelector("svg")?.innerHTML ?? "");
    expect(new Set(glyphs).size).toBeGreaterThan(1);
  });
});
