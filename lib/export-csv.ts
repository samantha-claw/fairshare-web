// ==========================================
// 📋 CSV EXPORT — EXPENSES AND BALANCES
// ==========================================
// #49: separated from the PDF path so importing a CSV writer never pulls @react-pdf/renderer.

import { getCategoryInfo } from "@/types/group";
import {
  type GroupExportData,
  sanitizeFileName,
  escapeCSVField,
  downloadBlob,
} from "@/lib/export-shared";

export function exportGroupExpensesCSV(data: GroupExportData): void {
  const { expenses, members, group } = data;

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
      expense.amount.toFixed(2),
      group.currency || "USD",
    ];
  });

  const totalAmount = expenses.reduce((sum, e) => sum + Number(e.amount), 0);
  rows.push([
    "",
    `TOTAL (${expenses.length} expenses)`,
    "",
    "",
    totalAmount.toFixed(2),
    group.currency || "USD",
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

  const headers = [
    "Member",
    "Total Paid",
    "Total Owed",
    "Net Balance",
    "Currency",
  ];

  const rows = balances.map((b) => [
    escapeCSVField(b.display_name),
    b.total_paid.toFixed(2),
    b.total_owed.toFixed(2),
    b.net_balance.toFixed(2),
    group.currency || "USD",
  ]);

  const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
  const BOM = "\uFEFF";

  const fileName = `FairShare_${sanitizeFileName(group.name)}_Balances.csv`;
  downloadBlob(
    new Blob([BOM + csv], { type: "text/csv;charset=utf-8" }),
    fileName
  );
}
