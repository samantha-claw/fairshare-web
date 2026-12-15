"use client";

import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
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
export function useGroupData(groupId: string) {
  const router = useRouter();
  const supabase = createClient();

  /* ── State ───────────────────────────────────────────── */
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [group, setGroup] = useState<Group | null>(null);
  // #34/#268: the owner gets {active, expires_at}; everyone else gets null. Never a token.
  const [invite, setInvite] = useState<GroupInvite | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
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
      router.replace("/login");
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
      return;
    }

    // 3. Hydrate state
    setGroup(data.group as Group);
    // #268: owner gets {active, expires_at}, everyone else null. Parsed rather than cast, so a
    // renamed field fails here instead of rendering "no link is active" with nothing failing.
    setInvite(parseGroupInvite(data.invite));

    setMembers(
      (data.members || []).map((m: any) => ({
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
    setBalances((data.balances as Balance[]) || []);
    setCurrencyBalances(Array.isArray(data.balances_by_currency) ? data.balances_by_currency : null);

    // إصلاح تعارض واجهة المستخدم (UI Shape Mismatch) للتسويات
    const mapSettlements = (arr: any[]) => {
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
}, [supabase, groupId, router]);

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
  const canLeave = myNetBalance === 0;

  const totalGroupExpenses = useMemo(
    () => expenses.reduce((sum, e) => sum + Number(e.amount), 0),
    [expenses]
  );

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
    totalGroupExpenses,
    allActivities,

    refetch: fetchData,
  };
}