"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter } from "@/i18n/navigation";
import { currentPathWithSearch, loginHref } from "@/lib/auth/login-href";
import { createClient } from "@/lib/supabase/client";

// ==========================================
// ⚙️ LOGIC & STATE
// ==========================================

/** One currency bucket of the caller's balance in an archived group. */
export type ArchivedGroupBalance = {
  currency: string;
  totalPaid: number;
  totalOwed: number;
  netBalance: number;
};

/**
 * One archived group, as the page shows it.
 *
 * #477: `my_archived_groups()` returns its rows **per member, per currency** - the body is the
 * caller's archived groups crossed with `group_balances(group_id)`, and `group_balances()` emits one
 * row for every participant crossed with every currency bucket that holds money, plus the group's own
 * currency. So a group is identified by `groupId` here, its money is a list of buckets rather than one
 * figure, and the buckets are never added together: the overview keeps them side by side (#112, #615)
 * because a sum across currencies is a number that means nothing.
 *
 * The active dashboard reads the same shape and picks its own row the same way
 * (`use-group-data.ts`, `balances.find((b) => b.user_id === currentUser)`), which is why this hook
 * filters on `user_id` and the page is built for more than one currency.
 *
 * `name` comes from `groups`, not from the function. The function's `display_name` and `avatar_url`
 * are `group_balances()`'s fields, and those are the *participant's* profile name and picture, not the
 * group's - the function returns no group name at all (see its select list in
 * `20261226020000_group_archive.sql`). Reading the group row is allowed on an archived group:
 * archiving filters the balance lists, not the read policies. `groups` has no image column, so a card
 * shows the name and no avatar.
 */
export type ArchivedGroupRow = {
  groupId: string;
  name: string;
  balances: ArchivedGroupBalance[];
};

/** The raw row the RPC returns, before it is grouped. */
type ArchivedGroupRpcRow = {
  group_id: string;
  user_id: string;
  display_name: string | null;
  avatar_url: string | null;
  total_paid: number | string | null;
  total_owed: number | string | null;
  net_balance: number | string | null;
  currency: string | null;
};

/** The group row this page needs, which the balance function does not carry. */
type GroupRow = { id: string; name: string | null };

/**
 * PostgREST hands `numeric` back as a string when the value does not fit a JS number exactly, so the
 * money columns are read through this rather than trusted to be numbers. A value that is not a number
 * at all becomes 0 rather than NaN, because `NaN` in a formatted amount renders as "NaN" on the page.
 */
function amount(value: number | string | null): number {
  const parsed = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * The archived groups the signed-in person can still read.
 *
 * An archived group is read-only and no longer appears in `my_group_balances()`, so this is the only
 * list that returns it. The archived/active filter lives in the function, not in an RLS policy, so
 * history stays readable. The things this hook does itself are the ones the function leaves to the
 * caller: keep the caller's own rows (the function returns every member's), fold them into one entry
 * per group with one bucket per currency, and read the group's name.
 */
export function useArchivedGroups() {
  const router = useRouter();
  const pathname = usePathname();
  const supabase = createClient();

  const [loading, setLoading] = useState(true);
  const [groups, setGroups] = useState<ArchivedGroupRow[]>([]);
  const [failed, setFailed] = useState(false);

  const fetchArchived = useCallback(async () => {
    try {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (!user || authError) {
        router.replace(
          loginHref(
            currentPathWithSearch(
              pathname,
              typeof window === "undefined" ? "" : window.location.search
            )
          )
        );
        return;
      }

      const { data, error } = await supabase.rpc("my_archived_groups");
      if (error) throw error;

      const rows = ((data ?? []) as ArchivedGroupRpcRow[]).filter(
        (row) => row.user_id === user.id
      );

      // The names, in one read for the whole page rather than one per group. A failure here is the
      // list's failure: a card with no name is worse than a page that says it could not load.
      const names = new Map<string, string>();
      const groupIds = [...new Set(rows.map((row) => row.group_id))];
      if (groupIds.length > 0) {
        const { data: groupData, error: groupError } = await supabase
          .from("groups")
          .select("id, name")
          .in("id", groupIds);
        if (groupError) throw groupError;
        for (const group of (groupData ?? []) as GroupRow[]) {
          names.set(group.id, group.name ?? "");
        }
      }

      // Insertion order is the function's own order (`ORDER BY c.cur, pt.pid` inside
      // `group_balances`), so a Map keeps the groups in the order the database returned them.
      const byGroup = new Map<string, ArchivedGroupRow>();
      for (const row of rows) {
        const balance: ArchivedGroupBalance = {
          currency: row.currency ?? "USD",
          totalPaid: amount(row.total_paid),
          totalOwed: amount(row.total_owed),
          netBalance: amount(row.net_balance),
        };
        const existing = byGroup.get(row.group_id);
        if (existing) {
          existing.balances.push(balance);
        } else {
          byGroup.set(row.group_id, {
            groupId: row.group_id,
            name: names.get(row.group_id) ?? "",
            balances: [balance],
          });
        }
      }

      setGroups([...byGroup.values()]);
      setFailed(false);
    } catch {
      // #477: the page says so out loud rather than rendering an empty list. "No archived groups" and
      // "the list could not be read" look identical on screen, and only one of them is true.
      setFailed(true);
      setGroups([]);
    } finally {
      setLoading(false);
    }
  }, [pathname, router, supabase]);

  useEffect(() => {
    void fetchArchived();
  }, [fetchArchived]);

  return { loading, failed, groups, refetch: fetchArchived };
}
