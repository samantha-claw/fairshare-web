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
  description?: string;
  owner_id: string;
  created_at: string;
  currency: string;
}

export interface Member {
  id: string;
  username: string;
  full_name: string;
  display_name: string;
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
  created_at: string;
  paid_by: string;
  category?: ExpenseCategory;
  split_type?: string;
  profiles: { full_name: string; username: string; display_name: string };
  expense_splits?: { user_id: string; amount?: number; percentage?: number | string | null; shares?: number | string | null }[];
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