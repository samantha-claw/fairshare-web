// ==========================================
// 📦 IMPORTS
// ==========================================
// (none — pure type definitions)

// ==========================================
// 🧩 TYPES
// ==========================================

export interface Profile {
  display_name: string;
  avatar_url: string;
}

export interface OtherCurrencyBalance {
  currency: string;
  net_balance: number;
}

export interface GroupBalance {
  group_id: string;
  group_name: string;
  currency: string;
  net_balance: number;
  owner_id: string;
  created_at: string;
  // Reported beside net_balance by get_dashboard_data() for buckets that cannot be summed into it
  // (#144). Optional because older payloads and fixtures do not carry it.
  other_currency_balances?: OtherCurrencyBalance[];
  // #171: when the group was last used - its newest expense or settlement. `null` means the reader
  // looked and found neither, which is not activity. Optional because a payload from an RPC shape that
  // predates the field does not carry it at all, and the dashboard falls back to created_at then rather
  // than breaking if the migration is rolled back.
  last_activity_at?: string | null;
}

export interface RecentExpense {
  id: string;
  name: string;
  amount: number;
  created_at: string;
  group_id: string;
  paid_by_profile: { display_name: string; avatar_url: string } | null;
  expense_group: { name: string; currency?: string } | null;
  category?: string;
  split_type?: string;
  currency?: string;
}