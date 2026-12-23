// @vitest-environment jsdom
// #436 / #481 — the Add Expense button is disabled until a category is picked and at least one member
// is chosen, and nothing beside the button said either. The sheet explains its other incomplete states
// inside the block they belong to, so a person looking at the dead button had to hunt for the reason.
//
// The hint is derived from the same two conditions that disable the button, so these tests drive the
// real component through the three states and assert the sentence on screen each time, not a boolean.
import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const catalog = JSON.parse(
  readFileSync(join(process.cwd(), "messages", "en.json"), "utf8")
) as Record<string, Record<string, string>>;

// Both catalogues, and the active one is switchable per test: a claim that the Arabic sentence is
// rendered has to come from rendering it, not from reading the JSON.
vi.mock("next-intl", () => {
  const catalogues = {
    en: JSON.parse(readFileSync(join(process.cwd(), "messages", "en.json"), "utf8")),
    ar: JSON.parse(readFileSync(join(process.cwd(), "messages", "ar.json"), "utf8")),
  } as Record<string, any>;
  const messages = () =>
    (globalThis as { __testLocale?: string }).__testLocale === "ar" ? catalogues.ar : catalogues.en;
  const resolve = (namespace: string | undefined, key: string, values?: Record<string, unknown>) => {
    let node: unknown = namespace
      ? namespace.split(".").reduce<unknown>((acc, part) => (acc as Record<string, unknown>)?.[part], messages())
      : messages();
    for (const part of key.split(".")) {
      node = (node as Record<string, unknown>)?.[part];
    }
    if (typeof node !== "string") return `${namespace ? `${namespace}.` : ""}${key}`;
    let out = node;
    if (values) {
      for (const [name, value] of Object.entries(values)) {
        out = out.split(`{${name}}`).join(String(value));
      }
    }
    return out;
  };
  return {
    useTranslations: (namespace?: string) => (key: string, values?: Record<string, unknown>) =>
      resolve(namespace, key, values),
    useLocale: () => ((globalThis as { __testLocale?: string }).__testLocale === "ar" ? "ar" : "en"),
  };
});

import { fireEvent } from "@testing-library/react";
import { ExpenseModal } from "@/app/[locale]/dashboard/groups/[id]/_components/expense-modal";
import type { ExpenseCategory, Member } from "@/types/group";

const ME = "11111111-2222-3333-4444-555555555555";
const OTHER = "22222222-3333-4444-5555-666666666666";

const MEMBERS = [
  { id: ME, display_name: "Sam", avatar_url: null },
  { id: OTHER, display_name: "Ali", avatar_url: null },
] as unknown as Member[];

/**
 * Two harnesses, because the two halves of the hint need opposite starting states: an empty split to
 * show both missing pieces, and a seeded one so the modal takes its "editing" path and reports the
 * split valid, which is what the last two states are about.
 */
const SEEDED_SPLITS = [
  { userId: ME, amount: 20 },
  { userId: OTHER, amount: 20 },
] as unknown as never[];

function Harness({ seeded = false }: { seeded?: boolean }) {
  const [category, setCategory] = useState<ExpenseCategory | null>(null);

  return (
    <ExpenseModal
      isOpen
      onClose={() => {}}
      editingExpenseId={null}
      expenseName="Dinner"
      onExpenseNameChange={() => {}}
      expenseAmount="40"
      onExpenseAmountChange={() => {}}
      members={MEMBERS}
      submitting={false}
      onSubmit={() => {}}
      currency="USD"
      paidBy={ME}
      onPaidByChange={() => {}}
      currentUserId={ME}
      initialSplitType="equal"
      initialSplits={seeded ? SEEDED_SPLITS : []}
      initialAmount=""
      category={category}
      onCategoryChange={setCategory}
    />
  );
}

/** The submit button: the sheet's title and the button carry the same label, so pick the button. */
function submitButton() {
  const button = screen
    .getAllByText(catalog.expenseModal.addTitle)
    .map((element) => element.closest("button"))
    .find(Boolean) as HTMLButtonElement | undefined;
  if (!button) throw new Error("submit button not found");
  return button;
}

/** Click the control that carries this label, not the text node inside it. */
function clickControl(label: string) {
  const candidates = screen
    .getAllByText(label)
    .filter((node) => !node.closest("option, select"))
    .map((node) => node.closest('button, [role="button"], label') ?? node);
  const element = candidates[0] as HTMLElement | undefined;
  if (!element) throw new Error(`no control labelled ${label}`);
  fireEvent.click(element);
}

function hint() {
  return document.querySelector('[data-testid="expense-submit-hint"]');
}

describe("#436 / #481 the submit says what is missing, beside the button", () => {
  it("names both missing pieces on open, and the button is disabled", () => {
    render(<Harness />);

    expect(submitButton().disabled).toBe(true);
    expect(hint()?.textContent).toBe(catalog.expenseModal.submitNeedsCategoryAndMember);
  });

  it("drops the category half once a category is picked, and keeps naming the member", () => {
    render(<Harness />);

    clickControl(catalog.categories.food);

    expect(submitButton().disabled).toBe(true);
    expect(hint()?.textContent).toBe(catalog.expenseModal.submitNeedsMember);
  });

  it("says only the category is missing when the split is already valid", () => {
    render(<Harness seeded />);

    expect(hint()?.textContent).toBe(catalog.expenseModal.submitNeedsCategory);

    clickControl(catalog.categories.food);
    expect(hint()).toBeNull();
    expect(submitButton().disabled).toBe(false);
  });

  it("keeps the hint off the screen once the form can be submitted", () => {
    render(<Harness seeded />);

    clickControl(catalog.categories.food);

    expect(hint()).toBeNull();
    expect(submitButton().disabled).toBe(false);
  });

  it("renders the Arabic sentence in Arabic, from the Arabic catalogue", () => {
    (globalThis as { __testLocale?: string }).__testLocale = "ar";
    const arCatalog = JSON.parse(
      readFileSync(join(process.cwd(), "messages", "ar.json"), "utf8")
    ) as Record<string, Record<string, string>>;
    try {
      render(<Harness />);
      // Both pieces missing, in Arabic, on screen - not read out of the JSON.
      expect(hint()?.textContent).toBe(arCatalog.expenseModal.submitNeedsCategoryAndMember);

      cleanup();
      // Category picked, split still empty: the member half, in Arabic.
      render(<Harness />);
      clickControl(arCatalog.categories.food);
      expect(hint()?.textContent).toBe(arCatalog.expenseModal.submitNeedsMember);

      cleanup();
      render(<Harness seeded />);
      expect(hint()?.textContent).toBe(arCatalog.expenseModal.submitNeedsCategory);
      expect(arCatalog.expenseModal.submitNeedsCategory).not.toBe(
        catalog.expenseModal.submitNeedsCategory
      );
    } finally {
      delete (globalThis as { __testLocale?: string }).__testLocale;
    }
  });

  it("has copy for all three states in both locales", () => {
    for (const locale of ["en", "ar"]) {
      const messages = JSON.parse(
        readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8")
      );
      for (const key of ["submitNeedsCategory", "submitNeedsMember", "submitNeedsCategoryAndMember"]) {
        const copy = messages.expenseModal[key] as string;
        expect(typeof copy, `${locale}:${key}`).toBe("string");
        // A sentence, not a key path, and not the same sentence in the two locales.
        expect(copy, `${locale}:${key}`).toMatch(/\s/);
        expect(copy, `${locale}:${key}`).not.toMatch(/^[a-zA-Z.]+$/);
      }
      if (locale !== "en") {
        expect(messages.expenseModal.submitNeedsCategoryAndMember).not.toBe(
          catalog.expenseModal.submitNeedsCategoryAndMember
        );
      }
    }
  });
});
