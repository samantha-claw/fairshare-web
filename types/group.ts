// ==========================================
// 📦 IMPORTS
// ==========================================
// (none — pure type definitions)

// ==========================================
// 🧩 TYPES
// ==========================================

/**
 * #34/#268: what `get_group_details` returns for the owner instead of the token itself. `null` for
 * everyone else, because the plaintext token only ever comes back from a mint.
 */
export interface GroupInvite {
  active: boolean;
  expires_at: string | null;
}

export interface Group {
  id: string;
  name: string;
  /** #474: the RPC returns JSON null for a group created without one, so null as well as absent. */
  description?: string | null;
  owner_id: string;
  created_at: string;
  currency: string;
  /** #477: set by `archive_group()`; the only signal the group page needs to render read-only. */
  archived_at?: string | null;
  /** #477: who archived it. The RPC returns it with the row; the page does not show it. */
  archived_by?: string | null;
}

export interface Member {
  id: string;
  username: string;
  full_name: string;
  display_name: string;
  // The expense form reads a `name` before it falls back to the profile fields; some call sites pass
  // a member shape that carries it, so it is optional here rather than reached for with a cast.
  name?: string | null;
  avatar_url: string;
  profiles: {
    username: string;
    full_name: string;
    display_name: string;
    avatar_url: string;
  };
}

export type ExpenseCategory =
  | "food"
  | "transport"
  | "housing"
  | "entertainment"
  | "shopping"
  | "health"
  | "education"
  | "travel"
  | "utilities"
  | "other";

/**
 * The stored value and its icon. The label is not here on purpose: it is a translated string, so it
 * lives in the `categories` namespace of each catalog, keyed by the value (#219). A label in this
 * file is how ten English strings ended up in an Arabic UI.
 */
export const EXPENSE_CATEGORIES: {
  value: ExpenseCategory;
  emoji: string;
}[] = [
  { value: "food", emoji: "🍽️" },
  { value: "transport", emoji: "🚗" },
  { value: "housing", emoji: "🏠" },
  { value: "entertainment", emoji: "🎬" },
  { value: "shopping", emoji: "🛒" },
  { value: "health", emoji: "💊" },
  { value: "education", emoji: "📚" },
  { value: "travel", emoji: "✈️" },
  { value: "utilities", emoji: "💡" },
  { value: "other", emoji: "📦" },
];

export function getCategoryInfo(category: string | undefined | null): {
  value: ExpenseCategory;
  emoji: string;
} {
  const found = EXPENSE_CATEGORIES.find((c) => c.value === category);
  return found || EXPENSE_CATEGORIES[EXPENSE_CATEGORIES.length - 1]; // "other"
}

export interface Expense {
  id: string;
  name: string;
  amount: number;
  /**
   * #619: the currency this row was recorded in. `get_group_details` sends it as of
   * `20261225010000_group_details_expense_currency`, so every row the RPC returns carries the key,
   * and `expenses.currency` is `NOT NULL DEFAULT 'USD'`, so the value it carries is a real code
   * rather than a null. It stays optional and nullable here only because callers construct these
   * objects by hand without it - the test fixtures in `tests/export-csv-money.test.ts` and
   * `tests/analysis-tab-money.test.tsx` do exactly that - and every read still falls back to the
   * group's code for that case. The fallback is a guard, not a description of the payload.
   */
  currency?: string | null;
  created_at: string;
  paid_by: string;
  category?: ExpenseCategory;
  split_type?: string;
  profiles: { full_name: string; username: string; display_name: string; avatar_url?: string | null };
  // #7: the split rows come back embedded, with the profile of each member and the two amount
  // columns different RPCs use. Naming them is what removed the `any`s that read them.
  expense_splits?: {
    id?: string;
    user_id: string;
    amount?: number;
    split_amount?: number;
    owed_amount?: number;
    percentage?: number | string | null;
    shares?: number | string | null;
    profiles?: { display_name?: string | null; full_name?: string | null; avatar_url?: string | null } | null;
  }[];
}

export interface SearchResult {
  id: string;
  username: string;
  full_name: string;
  display_name: string;
  avatar_url: string;
}

export interface InvitableFriend {
  friend_id: string;
  friend_username: string;
  friend_full_name: string;
  friend_display_name: string;
  friend_avatar_url: string;
}

export interface Balance {
  user_id: string;
  display_name: string;
  avatar_url: string;
  total_paid: number;
  total_owed: number;
  net_balance: number;
}

export interface CurrencyBalance extends Balance {
  currency: string;
}

export interface Settlement {
  id: string;
  group_id: string;
  from_user: string;
  to_user: string;
  amount: number;
  status: "pending" | "completed" | "rejected";
  notes: string | null;
  created_at: string;
  created_by: string;
  from_profile: { display_name: string; username: string; avatar_url: string };
  to_profile: { display_name: string; username: string; avatar_url: string };
}

export type ActivityItem =
  | (Expense & { type: "expense" })
  | (Settlement & { type: "settlement" });

/**
 * #265: one row of the group's `activity_log`, read directly. `action` is a string rather than the
 * enum, deliberately: the enum lives in Postgres, the app has no generated types for it, and a value
 * the app does not know yet has to be renderable as a generic line instead of a type error.
 */
export interface ActivityLogRow {
  id: string;
  action: string;
  metadata: Record<string, unknown> | null;
  created_at: string;
  user_id: string;
}