"use client";

// ==========================================
// 📦 IMPORTS
// ==========================================
import { useCallback, useEffect, useState } from "react";
import { useLocale } from "next-intl";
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
  /**
   * When the group was archived, from `groups.archived_at`. The function does not return it, so the
   * list reads it with the name; the card prints it, because "read-only" without a date is a state
   * with no history and a person who archived a group months ago has no other way to see when.
   */
  archivedAt: string | null;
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

/**
 * The group row this page needs, which the balance function does not carry.
 *
 * `name` is `text NOT NULL` (`20261210202000_baseline_public_schema.sql:95`) and carries a 1..80 CHECK
 * (`group_name_length`, tightened in `20261221160000_group_name_max_80.sql`), so this type says
 * `string` rather than `string | null`: a row we can read cannot have a missing or empty name.
 */
type GroupRow = { id: string; name: string; archived_at: string | null };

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
 * per group with one bucket per currency, read the group's name, and put the list in a stable order.
 */
export function useArchivedGroups() {
  const router = useRouter();
  const pathname = usePathname();
  const locale = useLocale();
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
      const names = new Map<string, GroupRow>();
      const groupIds = [...new Set(rows.map((row) => row.group_id))];
      if (groupIds.length > 0) {
        const { data: groupData, error: groupError } = await supabase
          .from("groups")
          .select("id, name, archived_at")
          .in("id", groupIds);
        if (groupError) throw groupError;
        for (const group of (groupData ?? []) as GroupRow[]) {
          names.set(group.id, group);
        }
      }

      /**
       * #477: `groups.name` is `text NOT NULL`, so an id we read out of `my_archived_groups()` that has
       * no name here is not a row with a missing name - it is a read that did not come back whole,
       * which on an archived group means RLS hid the row or it went away between the two reads. A
       * blank title on the card would read as a rendering bug and leave the reader to guess; throwing
       * puts the page in the `failed` state, which says what actually happened.
       */
      const groupRowOf = (groupId: string): GroupRow => {
        const groupRow = names.get(groupId);
        if (groupRow === undefined) {
          throw new Error(`#477: no readable groups row for archived group ${groupId}`);
        }
        return groupRow;
      };

      // #477: the order across groups is not the database's, and this no longer claims it is.
      // `group_balances()` has an `ORDER BY c.cur, pt.pid` of its own, but `my_archived_groups()` has
      // no outer ORDER BY, so the order groups come back in is whatever the join produced and can
      // differ between two reads. The list is sorted here instead, by name with the same
      // `localeCompare(..., locale, { sensitivity: "base" })` the active groups list sorts with, so it
      // is stable across reads and reads the same way in both languages.
      const byGroup = new Map<string, ArchivedGroupRow>();
      for (const row of rows) {
        let group = byGroup.get(row.group_id);
        if (!group) {
          const groupRow = groupRowOf(row.group_id);
          group = {
            groupId: row.group_id,
            name: groupRow.name,
            archivedAt: groupRow.archived_at,
            balances: [],
          };
          byGroup.set(row.group_id, group);
        }
        // #477: a bucket with no currency is dropped rather than given one. The currencies come from
        // `expenses.currency` and `settlements.currency`, both NOT NULL and format-checked
        // (`settlements_currency_format`, `^[A-Z]{3}$`), so a null here means the function's shape
        // changed rather than that a currency is missing - and a line we cannot label cannot be
        // printed truthfully. Falling back to the group's own currency would be the guess the bucket
        // split exists to avoid (#112, #615): legacy rows can carry a currency the group no longer
        // uses. A dropped line is an omission; a wrong symbol on a money figure is the kind of wrong
        // nobody re-checks.
        if (row.currency === null || row.currency === "") continue;
        group.balances.push({
          currency: row.currency,
          totalPaid: amount(row.total_paid),
          totalOwed: amount(row.total_owed),
          netBalance: amount(row.net_balance),
        });
      }

      setGroups(
        [...byGroup.values()].sort((a, b) =>
          a.name.localeCompare(b.name, locale, { sensitivity: "base" })
        )
      );
      setFailed(false);
    } catch {
      // #477: the page says so out loud rather than rendering an empty list. "No archived groups" and
      // "the list could not be read" look identical on screen, and only one of them is true.
      setFailed(true);
      setGroups([]);
    } finally {
      setLoading(false);
    }
  }, [locale, pathname, router, supabase]);

  useEffect(() => {
    void fetchArchived();
  }, [fetchArchived]);

  return { loading, failed, groups, refetch: fetchArchived };
}
