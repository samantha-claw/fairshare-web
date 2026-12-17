// Regression test for issue #135: the Arabic PDF throws
// "Cannot read properties of undefined (reading 'id')" from @react-pdf/textkit.
//
// The crash is warm-state dependent: in one process, render an Arabic report whose
// expense table is empty, then render one that has an expense. The second render
// throws on @react-pdf/textkit 6.3.0 and renders fine on 6.4.0+.
//
// Drop this file in tests/ and run `npx vitest run tests/issue-135-repro.test.ts`.

import { describe, expect, it } from "vitest";
import { Font, renderToBuffer } from "@react-pdf/renderer";
import path from "node:path";
import { GroupReportDocument } from "@/lib/pdf/group-report";

Font.register({
  family: "IBM Plex Sans Arabic",
  fonts: [
    { src: path.resolve("public/fonts/ibm-plex-sans-arabic/IBMPlexSansArabic-Regular.ttf"), fontWeight: 400 },
    { src: path.resolve("public/fonts/ibm-plex-sans-arabic/IBMPlexSansArabic-Bold.ttf"), fontWeight: 700 },
  ],
});

const now = "2026-12-12T12:00:00Z";
const group = { id: "g1", name: "Currency probe", currency: "EUR", owner_id: "c1", created_at: now };
const members = [
  { id: "c1", display_name: "Sam", username: "sam", avatar_url: null, role: "owner", joined_at: now },
  { id: "c2", display_name: "Alex", username: "alex", avatar_url: null, role: "member", joined_at: now },
];
const currencyBalances = [
  { user_id: "c1", display_name: "Sam", avatar_url: null, total_owed: 2, total_paid: 4, net_balance: 2, currency: "EUR" },
  { user_id: "c2", display_name: "Alex", avatar_url: null, total_owed: 2, total_paid: 0, net_balance: -2, currency: "EUR" },
];
const expense = {
  id: "e1", group_id: "g1", name: "item", amount: 10, currency: "USD", paid_by: "c1", category: "food", created_at: now,
  expense_splits: [{ user_id: "c1", amount: 5 }, { user_id: "c2", amount: 5 }],
};

const report = (expenseCount: number) =>
  GroupReportDocument({
    group,
    members,
    expenses: Array.from({ length: expenseCount }, () => expense),
    currencyBalances,
    plan: null,
    formerMembers: [],
    pendingSettlements: [],
    completedSettlements: [],
    totalGroupExpensesMinor: 10 * expenseCount,
    currentUserId: "c1",
    locale: "ar",
  } as never) as never;

describe("issue #135", () => {
  it("renders an Arabic report after an Arabic report with no expenses", async () => {
    await renderToBuffer(report(0));
    await expect(renderToBuffer(report(1))).resolves.toBeTruthy();
  });
});
