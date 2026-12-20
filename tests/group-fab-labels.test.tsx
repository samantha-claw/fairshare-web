// @vitest-environment jsdom
// #346 — the group page's floating action button offered "Expenses" and "Settle", which are the two
// tab names two rows above it. "Expenses" opened the Add Expense dialog, so in the state most groups
// are in most of the time (at least one expense, so no empty-state button) there was no control
// labelled with the thing a person came to do.
//
// The labels now come from a `groupActions` block of their own, one key per action, in both catalogs.
// This file holds the copy and the menu to account in both languages, and the page to the keys it
// renders. The page half is a source
// check on purpose: rendering the page needs a group, a session and four hooks, and the thing under
// test is which key reaches `t()`, not what the page does with the group.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

import { FloatingActionMenu } from "@/components/ui/floating-action-menu";

type Catalog = Record<string, unknown>;

const catalog = (locale: string): Catalog =>
  JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8")) as Catalog;

const page = () =>
  readFileSync(
    resolve(process.cwd(), "app/[locale]/dashboard/groups/[id]/page.tsx"),
    "utf8",
  );

/** The two keys the action menu uses, and the two it must never use again. */
const ACTION_KEYS = ["groupActions.addExpense", "groupActions.settleUp"];
const TAB_KEYS = ["groupTabs.expenses", "groupTabs.settle"];

function at(source: Catalog, path: string): string {
  const value = path.split(".").reduce<unknown>((node, key) => {
    if (node && typeof node === "object") return (node as Record<string, unknown>)[key];
    return undefined;
  }, source);
  if (typeof value !== "string") throw new Error(`no string at ${path}`);
  return value;
}

afterEach(cleanup);

describe("#346 the action button says what its actions do", () => {
  for (const locale of ["en", "ar"]) {
    it(`has a distinct action label for each item in ${locale}`, () => {
      const messages = catalog(locale);

      // Both keys resolve in this catalog, and each one says something different from the tab it
      // sits under. The tab strings are asserted to exist too, so a missing tab key cannot make this
      // pass by comparing two empty strings.
      const [addLabel, settleLabel] = ACTION_KEYS.map((key) => at(messages, key));
      const [expensesTab, settleTab] = TAB_KEYS.map((key) => at(messages, key));

      expect(addLabel.length).toBeGreaterThan(0);
      expect(settleLabel.length).toBeGreaterThan(0);
      expect(addLabel).not.toBe(expensesTab);
      expect(settleLabel).not.toBe(settleTab);
    });
  }

  it("renders the two action labels in the menu, and neither tab name", () => {
    const messages = catalog("en");
    const options = ACTION_KEYS.map((key) => ({
      label: at(messages, key),
      onClick: () => {},
    }));

    render(<FloatingActionMenu options={options} />);
    fireEvent.click(screen.getByRole("button", { name: "toggleMenu" }));

    // The menu is open and carries both actions: the positive half.
    expect(screen.getByRole("button", { name: at(messages, "groupActions.addExpense") })).toBeTruthy();
    expect(screen.getByRole("button", { name: at(messages, "groupActions.settleUp") })).toBeTruthy();

    // And the tab names it used to show are not there. The tab strings are non-empty (asserted above),
    // so this is a real absence rather than a search for nothing.
    expect(screen.queryByRole("button", { name: at(messages, "groupTabs.expenses") })).toBeNull();
    expect(screen.queryByRole("button", { name: at(messages, "groupTabs.settle") })).toBeNull();
  });

  it("builds the menu from the action keys, not from the tab keys", () => {
    const source = page();
    const block = source.slice(source.indexOf("const fabOptions"), source.indexOf("/* ── Render"));
    // The block has to be the real one before its contents mean anything.
    expect(block.length).toBeGreaterThan(0);
    expect(block).toContain("onClick: expenseCtl.openAddExpenseModal");
    expect(block).toContain("onClick: settleCtl.openSettleUpModal");

    for (const key of ACTION_KEYS) expect(block).toContain(`t('${key}')`);
    for (const key of TAB_KEYS) expect(block).not.toContain(`t('${key}')`);
  });
});
