// ==========================================
// 📋 CSV EXPORT — EXPENSES AND BALANCES
// ==========================================
// #49: separated from the PDF path so importing a CSV writer never pulls @react-pdf/renderer.

import { getCategoryInfo } from "@/types/group";
import { fromMinorUnits, toMinorUnitsOrNull } from "@/lib/money";
import { sumMinorAmounts } from "@/lib/analysis-money";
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
      csvMoney(expense.amount, currency),
      currency,
    ];
  });

  // #112: the total is summed in minor units, so a group of many amounts cannot drift and the digits
  // come from the currency rather than a hardcoded two.
  const { totalMinor } = sumMinorAmounts(
    expenses.map((e) => e.amount),
    currency
  );
  rows.push([
    "",
    `TOTAL (${expenses.length} expenses)`,
    "",
    "",
    fromMinorUnits(totalMinor, currency),
    currency,
  ]);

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
