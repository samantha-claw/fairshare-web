// ==========================================
// 📋 CSV EXPORT — EXPENSES AND BALANCES
// ==========================================
// #49: separated from the PDF path so importing a CSV writer never pulls @react-pdf/renderer.

import { getCategoryInfo } from "@/types/group";
import { fromMinorUnits, toMinorUnitsOrNull } from "@/lib/money";
import { sumMinorAmountsByCurrency } from "@/lib/analysis-money";
import {
  type GroupExportData,
  sanitizeFileName,
  escapeCSVField,
  downloadBlob,
} from "@/lib/export-shared";

/**
 * A stored amount as CSV money: the currency's own precision, from exact minor units, or an empty
 * cell when the value is not an amount of that currency (#112).
 */
function csvMoney(amount: number | string | null | undefined, currency: string): string {
  const minor = toMinorUnitsOrNull(amount, currency);
  return minor === null ? "" : fromMinorUnits(minor, currency);
}

export function exportGroupExpensesCSV(data: GroupExportData): void {
  const { expenses, members, group } = data;
  const currency = group.currency || "USD";

  const headers = [
    "Date",
    "Description",
    "Category",
    "Paid By",
    "Amount",
    "Currency",
  ];

  // #619: a row is written in the currency it was recorded in - its own code in the Currency column and
  // its amount read with that currency's exponent. A row without a currency is a row in the group's.
  // Since `20261225010000_group_details_expense_currency` the RPC sends `e.currency` on every row, so
  // the fallback below is the defensive path for a hand-built object, not a description of the
  // payload - it used to describe a column the function withheld, and the function no longer does.
  const rowCurrency = (expense: { currency?: string | null }) => expense.currency || currency;

  const rows = expenses.map((expense) => {
    const category = getCategoryInfo(expense.category);
    const paidByMember = members.find((m) => m.id === expense.paid_by);
    const paidByName =
      paidByMember?.display_name ||
      paidByMember?.full_name ||
      "Unknown";

    return [
      new Date(expense.created_at).toISOString().split("T")[0],
      escapeCSVField(expense.name || "Untitled"),
      `${category.emoji} ${data.categoryLabel ? data.categoryLabel(category.value) : category.value}`,
      escapeCSVField(paidByName),
      csvMoney(expense.amount, rowCurrency(expense)),
      rowCurrency(expense),
    ];
  });

  // #112: the total is summed in minor units, so a group of many amounts cannot drift and the digits
  // come from the currency rather than a hardcoded two.
  //
  // #619: one TOTAL per currency, because a single figure across currencies is only right when they
  // share an exponent and never right when they do not. The group's own currency comes first, the
  // others follow in code order, so the line a reader looks for is in the same place every time. A
  // single-currency group, which is almost all of them, gets exactly the one row it got before.
  const { byCurrency } = sumMinorAmountsByCurrency(expenses, currency);
  const ordered = [
    ...byCurrency.filter((bucket) => bucket.currency === currency),
    ...byCurrency.filter((bucket) => bucket.currency !== currency),
  ];
  const counts = new Map<string, number>();
  for (const expense of expenses) {
    const code = rowCurrency(expense);
    counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  for (const bucket of ordered) {
    const count = counts.get(bucket.currency) ?? 0;
    rows.push([
      "",
      `TOTAL (${count} ${count === 1 ? "expense" : "expenses"})`,
      "",
      "",
      fromMinorUnits(bucket.minor, bucket.currency),
      bucket.currency,
    ]);
  }

  const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
  const BOM = "\uFEFF"; // UTF-8 BOM for Excel compatibility

  const fileName = `FairShare_${sanitizeFileName(group.name)}_Expenses.csv`;
  downloadBlob(
    new Blob([BOM + csv], { type: "text/csv;charset=utf-8" }),
    fileName
  );
}

export function exportGroupBalancesCSV(data: GroupExportData): void {
  const { balances, group } = data;
  const currency = group.currency || "USD";

  const headers = [
    "Member",
    "Total Paid",
    "Total Owed",
    "Net Balance",
    "Currency",
  ];

  const rows = balances.map((b) => [
    escapeCSVField(b.display_name),
    csvMoney(b.total_paid, currency),
    csvMoney(b.total_owed, currency),
    csvMoney(b.net_balance, currency),
    currency,
  ]);

  const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
  const BOM = "\uFEFF";

  const fileName = `FairShare_${sanitizeFileName(group.name)}_Balances.csv`;
  downloadBlob(
    new Blob([BOM + csv], { type: "text/csv;charset=utf-8" }),
    fileName
  );
}
