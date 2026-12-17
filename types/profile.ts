// ==========================================
// 📦 IMPORTS
// ==========================================
import type { BalanceTotals } from "@/lib/currency-totals";

// ==========================================
// 🧩 TYPES
// ==========================================

export interface UserProfile {
  id: string;
  username: string;
  full_name: string;
  display_name: string;
  avatar_url: string;
  bio: string;
  created_at: string;
  is_public: boolean;
}

export type FriendStatus = "none" | "pending" | "friends";

export interface ProfileGroup {
  group_id: string;
  group_name: string;
  currency: string;
  net_balance: number;
  created_at: string;
}

export interface ProfileActivity {
  id: string;
  name: string;
  amount: number;
  created_at: string;
  group_name: string;
  group_id: string;
  /**
   * #112: the group's currency. Without it the activity row formatted every expense as dollars, so a
   * 1234-yen expense in a yen group read as $1,234.00 on the profile.
   */
  currency?: string;
  type: "expense" | "settlement";
}

export interface ProfileStats {
  totalGroups: number;
  totalExpensesPaid: number;
  /**
   * #112: the three money stats, one subtotal per currency. They used to be three plain numbers added
   * across groups whose currencies differ, then formatted with `undefined` and read as USD.
   */
  balanceTotals: BalanceTotals;
}