// ==========================================
// 📤 EXPORT — SHARED SHAPE AND HELPERS
// ==========================================
// #49: the group page shipped the whole PDF engine in its first load because everything lived in
// lib/export.ts, which imports @react-pdf/renderer at module scope. The data shape and the helpers
// the CSV path needs now live here, with no PDF dependency, so the button can import the CSV
// functions statically and pull the renderer only when someone taps Download.

import type { Group, Member, Expense, Balance, CurrencyBalance, Settlement } from "@/types/group";
import type { SimplifiedTransfer } from "@/lib/settle-plan";

export interface GroupExportData {
  group: Group;
  members: Member[];
  expenses: Expense[];
  balances: Balance[];
  currencyBalances: CurrencyBalance[] | null;
  plan: SimplifiedTransfer[] | null | undefined;
  formerMembers: Pick<Member, "id" | "display_name" | "username" | "full_name">[];
  pendingSettlements: Settlement[];
  completedSettlements: Settlement[];
  /** The group's expense total in the group currency's minor units (#112). */
  totalGroupExpensesMinor: number;
  currentUserId?: string | null;
  locale?: string;
  /** Translated category name for a stored value; the caller owns the locale (#219). */
  categoryLabel?: (value: string) => string;
}

export function sanitizeFileName(name: string): string {
  return name
    .replace(/[^a-zA-Z0-9\u0600-\u06FF\s-_]/g, "")
    .replace(/\s+/g, "_")
    .slice(0, 50);
}

export function escapeCSVField(field: string): string {
  const neutralizedField = /^\s*[=+\-@]/.test(field) ? `'${field}` : field;

  if (
    neutralizedField.includes(",") ||
    neutralizedField.includes('"') ||
    neutralizedField.includes("\n") ||
    neutralizedField.includes("\r")
  ) {
    return `"${neutralizedField.replace(/"/g, '""')}"`;
  }
  return neutralizedField;
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
