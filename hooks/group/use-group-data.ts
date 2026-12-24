"use client";

import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { usePathname, useRouter } from "@/i18n/navigation";
import { currentPathWithSearch, loginHref } from "@/lib/auth/login-href";
import { createClient } from "@/lib/supabase/client";
import { sumMinorAmountsByCurrency, type CurrencyMinorTotal } from "@/lib/analysis-money";
import {
  toSimplifiedTransfers,
  type SimplifiedTransfer,
} from "@/lib/settle-plan";
import { parseGroupInvite } from "@/lib/group/invite";
import type {
  Group,
  GroupInvite,
  Member,
  Expense,
  Balance,
  CurrencyBalance,
  Settlement,
  ActivityItem,
} from "@/types/group";

/**
 * Owns a single copy of the group details and server settlement plan per page.
 */
/**
 * #65: how the group total is read. PostgREST caps a response at `max-rows` (1000 by default), so the
 * sum pages at that size; the page cap is a stop, not a limit, and hitting it fails loudly rather
 * than returning a figure that is short.
 */
export const EXPENSE_AMOUNT_PAGE = 1000;
export const EXPENSE_AMOUNT_MAX_PAGES = 100;

/**
 * #151: the row shapes the group RPC returns, named instead of `any`. The mapper below renames
 * `from_profile`/`to_profile` into the shapes the UI reads, so the rename is the one place a column
 * change has to be followed, and it now fails to type-check rather than rendering `undefined`.
 */
type RawMemberRow = Record<string, unknown> & {
  profiles?: { username?: string | null; full_name?: string | null; display_name?: string | null; avatar_url?: string | null } | null;
};

/**
 * #151: the settlement row as the RPC sends it, plus the two aliases the old UI reads. Typed from
 * `Settlement` rather than `any` so a renamed column fails to type-check here instead of reaching a
 * screen as `undefined`.
 */
type RawSettlementRow = Settlement & {
  profiles_from?: Settlement["from_profile"];
  profiles_to?: Settlement["to_profile"];
};

export function useGroupData(groupId: string) {
  const router = useRouter();
  const pathname = usePathname();
  const supabase = createClient();

  /* ── State ───────────────────────────────────────────── */
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [group, setGroup] = useState<Group | null>(null);
  // #34/#268: the owner gets {active, expires_at}; everyone else gets null. Never a token.
  const [invite, setInvite] = useState<GroupInvite | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  // #65: the group total, read separately from the expense list. `get_group_details` returns the 50
  // newest rows, so summing that list showed the total of a window that also changed between reloads
  // when rows shared a timestamp.
  const [totalExpensesMinor, setTotalExpensesMinor] = useState(0);
  // #112 review: the sum leaves out a row it cannot read exactly. The count travels with the total so
  // the overview can say the figure is not the whole group's, the same way the analysis tab does.
  const [totalExpensesSkipped, setTotalExpensesSkipped] = useState(0);
  // #615: the total above is the group's own currency. A row recorded in another currency is kept in
  // its own bucket rather than added to it, because adding them is only correct when the two share an
  // exponent and never correct when they do not.
  const [totalExpensesOther, setTotalExpensesOther] = useState<CurrencyMinorTotal[]>([]);

  const [currentUser, setCurrentUser] = useState<string | null>(null);
  const [balances, setBalances] = useState<Balance[]>([]);
  const [currencyBalances, setCurrencyBalances] = useState<CurrencyBalance[] | null>(null);
  const [formerMembers, setFormerMembers] = useState<Member[]>([]);
  const [pendingSettlements, setPendingSettlements] = useState<Settlement[]>([]);
  const [completedSettlements, setCompletedSettlements] = useState<Settlement[]>([]);
  // The settlement plan comes from `simplify_group_debts` (#120), not from the browser (#121).
  const [plan, setPlan] = useState<{ groupId: string; rows: SimplifiedTransfer[] | null } | null>(null);
  const requestVersion = useRef(0);

  // Track initial load so refetches don't flash the full-page spinner
  const initialLoadDone = useRef(false);

/* ── Group and plan reads ────────────────────────────── */
const fetchData = useCallback(async () => {
  const version = ++requestVersion.current;
  setPlan(null);
  if (!initialLoadDone.current) setLoading(true);
  setError(null);

  try {
    // 1. Auth guard
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (version !== requestVersion.current) return;
    if (!user || authError) {
      router.replace(loginHref(currentPathWithSearch(pathname, typeof window === "undefined" ? "" : window.location.search)));
      return;
    }
    setCurrentUser(user.id);

    // 2. Single RPC — replaces 7 separate queries
    const { data, error: rpcError } = await supabase.rpc("get_group_details", {
      p_group_id: groupId,
    });

    if (version !== requestVersion.current) return;
    if (rpcError) throw rpcError;

    if (!data || !data.group) {
      // #160 — a code rather than a sentence. The page translates it, so an /ar visitor is not
      // shown English here, and this is the only error this hook sets.
      setError("not-found");
      setTotalExpensesMinor(0);
      setTotalExpensesSkipped(0);
      return;
    }

    // 3. Hydrate state
    setGroup(data.group as Group);
    // #268: owner gets {active, expires_at}, everyone else null. Parsed rather than cast, so a
    // renamed field fails here instead of rendering "no link is active" with nothing failing.
    setInvite(parseGroupInvite(data.invite));

    setMembers(
      (data.members || []).map((m: RawMemberRow) => ({
        ...m,
        profiles: m.profiles || {
          username: m.username,
          full_name: m.full_name,
          display_name: m.display_name,
          avatar_url: m.avatar_url,
        },
      }))
    );

    setFormerMembers((data.former_members as Member[]) || []);
    setExpenses((data.expenses as Expense[]) || []);

    // #65: every amount in the group, not the RPC's 50-row window. A sum over the window was both
    // incomplete and unstable: `ORDER BY created_at DESC LIMIT 50` has no tie-breaker, so rows that
    // share a timestamp came back in a different order per query and a different 50 were summed.
    //
    // #65 review: a single read is capped too. PostgREST caps every response at `max-rows` (1000 by
    // default, and nothing in this repo pins it), so one unbounded-looking select silently sums the
    // first 1000 rows - the same bug at a higher ceiling. So it pages until a short page arrives, and
    // orders by id because paging over an unordered set can repeat or skip rows.
    // #112: the total is summed in the group's own minor units, so a JPY group and a KWD group
    // cannot pick up a float artifact on the way to the screen, the CSV or the PDF.
    const groupCurrency = ((data.group as Group)?.currency as string) || "USD";
    // #615: each row is read in its own currency. `expenses.currency` is per row, so a group whose
    // currency changed after it had expenses holds rows in more than one; summing them all in the
    // group's currency read a JPY row with two decimals (a hundredfold error) and added a EUR row to
    // the dollars because both happen to have two. The group's bucket is the figure the screen leads
    // with; the others are reported beside it, never added to it.
    const totalsByCurrency = new Map<string, number>();
    let skippedRows = 0;
    for (let page = 0; page < EXPENSE_AMOUNT_MAX_PAGES; page++) {
      const { data: amountRows, error: amountError } = await supabase
        .from("expenses")
        .select("amount, currency")
        .eq("group_id", groupId)
        .order("id", { ascending: true })
        .range(page * EXPENSE_AMOUNT_PAGE, page * EXPENSE_AMOUNT_PAGE + EXPENSE_AMOUNT_PAGE - 1);

      if (amountError) throw amountError;
      if (version !== requestVersion.current) return;

      const rows = (amountRows ?? []) as { amount: number | string; currency?: string | null }[];
      const pageSum = sumMinorAmountsByCurrency(rows, groupCurrency);
      for (const { currency, minor } of pageSum.byCurrency) {
        totalsByCurrency.set(currency, (totalsByCurrency.get(currency) ?? 0) + minor);
      }
      skippedRows += pageSum.skipped;
      if (rows.length < EXPENSE_AMOUNT_PAGE) break;
      // A full last page means there may be more; anything shorter is the end. If the cap is ever hit
      // the total would be wrong, so it fails loudly instead of showing a number that is short.
      if (page === EXPENSE_AMOUNT_MAX_PAGES - 1) {
        throw new Error("group total: too many expenses to sum in one pass");
      }
    }
    setTotalExpensesMinor(totalsByCurrency.get(groupCurrency) ?? 0);
    setTotalExpensesSkipped(skippedRows);
    setTotalExpensesOther(
      [...totalsByCurrency.entries()]
        .filter(([currency]) => currency !== groupCurrency)
        .map(([currency, minor]) => ({ currency, minor }))
        .sort((a, b) => a.currency.localeCompare(b.currency))
    );
    setBalances((data.balances as Balance[]) || []);
    setCurrencyBalances(Array.isArray(data.balances_by_currency) ? data.balances_by_currency : null);

    // إصلاح تعارض واجهة المستخدم (UI Shape Mismatch) للتسويات
    const mapSettlements = (arr: RawSettlementRow[] | null | undefined) => {
      return (arr || []).map((s) => ({
        ...s,
        // نقوم بنسخ البيانات للأماكن التي قد تتوقعها واجهة المستخدم القديمة
        // لضمان عدم حدوث TypeError: Cannot read properties of undefined
        from_profile: s.from_profile,
        to_profile: s.to_profile,
        profiles_from: s.from_profile, 
        profiles_to: s.to_profile,
      }));
    };

    setPendingSettlements(mapSettlements(data.pending_settlements));
    setCompletedSettlements(mapSettlements(data.completed_settlements));

    try {
      const { data: rows, error: planError } = await supabase.rpc("simplify_group_debts", { _group_id: groupId });
      if (planError) throw planError;
      const parsed = toSimplifiedTransfers(rows);
      if (version === requestVersion.current) setPlan({ groupId, rows: parsed });
    } catch {
      if (version === requestVersion.current) setPlan({ groupId, rows: null });
    }
  } catch (err) {
    // #160 — a code, not the thrown message: the page decides what to say, and a network blip or an
    // expired session must not read as "this group is gone".
    if (version === requestVersion.current) {
      console.error("Failed to load group data:", err);
      setError("load-failed");
    }
  } finally {
    if (version === requestVersion.current) {
      setLoading(false);
      initialLoadDone.current = true;
    }
  }
}, [supabase, groupId, router, pathname]);

useEffect(() => {
  fetchData();
}, [fetchData]);

  /* ── Derived values ──────────────────────────────────── */
  const isOwner = currentUser === group?.owner_id;

  const otherMembers = useMemo(
    () => members.filter((m) => m.id !== currentUser),
    [members, currentUser]
  );

  const myBalance = balances.find((b) => b.user_id === currentUser);
  const myNetBalance = myBalance?.net_balance ?? 0;
  // #485 - `balances` keeps its old single-currency meaning, while `leave_group` refuses on ANY
  // non-zero bucket in ANY currency (20261212280000). Deciding the button from `balances` alone
  // offered Leave to a member whose current-currency net was zero but who still held money in an
  // older bucket, and the server then refused them. `balances_by_currency` is already fetched, so the
  // button can ask the same question the server asks. Before it loads, fall back to the single-currency
  // figure rather than offering an action that may be refused.
  const myCurrencyBalances = (currencyBalances ?? []).filter((b) => b.user_id === currentUser);
  const canLeave =
    myCurrencyBalances.length > 0
      ? myCurrencyBalances.every((b) => (b.net_balance ?? 0) === 0)
      : myNetBalance === 0;

  // #65: the state above, not a sum over `expenses`, which is only the newest 50 rows.
  const totalGroupExpensesMinor = totalExpensesMinor;
  // The rows the total had to leave out. Zero for a group whose every amount is readable.
  const totalGroupExpensesSkipped = totalExpensesSkipped;
  // #615: rows recorded in a currency other than the group's, each summed in its own minor units.
  // Never added to the total above - the overview lists them beside it, the way the spending card and
  // the donut keep their buckets separate (#112).
  const totalGroupExpensesByCurrency = totalExpensesOther;

  const allActivities: ActivityItem[] = useMemo(
    () =>
      [
        ...expenses.map((e) => ({ ...e, type: "expense" as const })),
        ...completedSettlements.map((s) => ({ ...s, type: "settlement" as const })),
      ].sort(
        (a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      ),
    [expenses, completedSettlements]
  );

  /* ── Public API ──────────────────────────────────────── */
  return {
    loading,
    error,
    group,
    invite,
    members,
    formerMembers,
    expenses,
    currentUser,
    balances,
    currencyBalances,
    pendingSettlements,
    completedSettlements,
    simplifiedDebts: plan?.groupId === groupId ? plan.rows : undefined,

    // Derived
    isOwner,
    otherMembers,
    myNetBalance,
    canLeave,
    totalGroupExpensesMinor,
    totalGroupExpensesSkipped,
    totalGroupExpensesByCurrency,
    allActivities,

    refetch: fetchData,
  };
}