"use server";

// [API] Stage 2B Step 5: the only way an expense gets written.
//
// Before this, the browser built the split payload and called the RPC directly, so the amounts that
// were stored were whatever the form computed, and a one-cent gap was allowed through by a tolerance
// in the RPC (#35). Now the browser submits the amount, the mode and the weight per participant, and
// this action recomputes the split through lib/split-plan.ts. The RPC keeps its own exact check, so
// a client that skips the action still cannot store a split that does not add up.
//
// Which client: the request-scoped server client from lib/supabase/server.ts, built from the anon key
// and the caller's cookies. Everything below - reading the group, reading the expense being edited,
// and the add/edit RPC - therefore runs as the signed-in user under RLS with that user's claims. No
// service-role client is used anywhere in this path: the membership guard, the ownership guard on
// edit, and the group_members RLS policies stay the authorization boundary, and this file adds no
// second copy of them to review. `auth.getUser()` is only here so an anonymous call fails with a
// clear message instead of a raw PostgREST error.

import { createClient } from "@/lib/supabase/server";
import { fromMinorUnits, toMinorUnits } from "@/lib/money";
import {
  decideSave,
  planSplit,
  type SplitKind,
  type StoredExpense,
  type SubmittedIntent,
} from "@/lib/split-plan";

export interface SaveExpenseParticipant {
  userId: string;
  /** The raw weight the user typed: shares for `shares`, a percentage for `percentage`. */
  weight?: number;
  /** The amount the form previewed, used only to recognise an untouched save. */
  amount?: string;
}

export interface SaveExpenseRequest {
  groupId: string;
  /** null to create a new expense. */
  expenseId: string | null;
  name: string;
  /** The amount as typed, e.g. "10" or "10.50". */
  amount: string;
  paidBy: string;
  category: string | null;
  splitType: SplitKind;
  participants: SaveExpenseParticipant[];
}

export type SaveExpenseErrorCode =
  | "unauthenticated"
  | "group_not_found"
  | "expense_not_found"
  | "invalid_request"
  | "refused"
  | "rpc_error";

export type SaveExpenseResult =
  | { ok: true; expenseId: string; unchanged: boolean }
  | {
      ok: false;
      code: SaveExpenseErrorCode;
      message: string;
      /**
       * #477: the SQLSTATE PostgREST answered with, when it sent one. `code` stays the generic
       * `rpc_error` bucket for callers that already branch on it, but the database's own code is the
       * only way to tell one refusal from another - `P0256` is an archived group, `42501` is a policy
       * refusal - and dropping it here meant no caller could ever see either.
       */
      sqlState?: string;
    };

function fail(
  code: SaveExpenseErrorCode,
  message: string,
  sqlState?: string
): SaveExpenseResult {
  return sqlState === undefined ? { ok: false, code, message } : { ok: false, code, message, sqlState };
}

/** numeric columns arrive as string or number depending on the driver; normalise without rounding. */
function asAmountString(value: unknown): string {
  return typeof value === "string" ? value : String(value);
}

async function loadStoredExpense(
  supabase: Awaited<ReturnType<typeof createClient>>,
  expenseId: string,
  currency: string
): Promise<StoredExpense | null> {
  const { data: expense, error: expenseError } = await supabase
    .from("expenses")
    .select("id, amount, name, paid_by, category, split_type")
    .eq("id", expenseId)
    .maybeSingle();

  if (expenseError || !expense) return null;

  const { data: rows, error: splitError } = await supabase
    .from("expense_splits")
    .select("user_id, amount, shares, percentage")
    .eq("expense_id", expenseId);

  if (splitError || !rows) return null;

  return {
    currency,
    amountMinor: toMinorUnits(asAmountString(expense.amount), currency),
    name: expense.name as string,
    paidBy: expense.paid_by as string,
    category: (expense.category as string | null) ?? null,
    splitType: expense.split_type as SplitKind,
    splits: rows.map((row) => ({
      userId: row.user_id as string,
      amountMinor: toMinorUnits(asAmountString(row.amount), currency),
      weight: row.shares as number | null,
      percentage: row.percentage === null ? null : Number(row.percentage),
    })),
  };
}

export async function saveExpense(request: SaveExpenseRequest): Promise<SaveExpenseResult> {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return fail("unauthenticated", "Sign in to save an expense.");

  if (!request.groupId || !request.paidBy || request.participants.length === 0) {
    return fail("invalid_request", "Choose who paid and who the expense is shared with.");
  }
  if (!request.name.trim()) {
    return fail("invalid_request", "Give the expense a name.");
  }

  const { data: group, error: groupError } = await supabase
    .from("groups")
    .select("id, currency")
    .eq("id", request.groupId)
    .maybeSingle();

  if (groupError || !group) return fail("group_not_found", "This group is no longer available.");
  const currency = group.currency as string;

  let totalMinor: number;
  try {
    totalMinor = toMinorUnits(request.amount, currency);
  } catch {
    return fail("invalid_request", "Enter an amount with at most two decimal places.");
  }

  // An untouched save must never move money, even when the stored row is one the current rules
  // cannot reproduce. decideSave compares what the money depends on, so a rename or a new payer is a
  // write rather than a no-op, a shares row with no stored weight is refused, and a save that only
  // changes a non-money field carries the stored splits through instead of recomputing them.
  let stored: StoredExpense | null = null;
  let keepStoredSplits = false;

  if (request.expenseId) {
    stored = await loadStoredExpense(supabase, request.expenseId, currency);
    if (!stored) return fail("expense_not_found", "This expense is no longer available.");

    let submittedSplits: SubmittedIntent["splits"] = [];
    try {
      submittedSplits = request.participants
        .filter((participant) => participant.amount !== undefined)
        .map((participant) => ({
          userId: participant.userId,
          amountMinor: toMinorUnits(participant.amount as string, currency),
          weight: participant.weight,
        }));
    } catch {
      // A preview we cannot read is not an untouched save; fall through to the plan, which names the
      // problem instead of guessing.
      submittedSplits = [];
    }

    if (submittedSplits.length > 0) {
      const decision = decideSave(stored, {
        totalMinor,
        name: request.name,
        paidBy: request.paidBy,
        category: request.category ?? null,
        splitType: request.splitType,
        splits: submittedSplits,
      });

      if (decision.kind === "refused") return fail("refused", decision.message);
      if (decision.kind === "unchanged") {
        return { ok: true, expenseId: request.expenseId, unchanged: true };
      }
      keepStoredSplits = decision.splits === "keep-stored";
    }
  }

  if (keepStoredSplits && stored) {
    // Only a non-money field changed, so the stored cents are sent back exactly as they are.
    const splitsPayload = stored.splits.map((split) => ({
      user_id: split.userId,
      amount: fromMinorUnits(split.amountMinor, currency),
      ...(stored?.splitType === "shares" && split.weight != null ? { shares: split.weight } : {}),
      ...(stored?.splitType === "percentage" && split.percentage != null
        ? { percentage: split.percentage.toFixed(2) }
        : {}),
    }));

    const { data, error } = await supabase.rpc("edit_expense_custom_split", {
      _expense_id: request.expenseId as string,
      _name: request.name,
      _amount: fromMinorUnits(stored.amountMinor, currency),
      _paid_by: request.paidBy,
      _splits: splitsPayload,
      _split_type: request.splitType,
      _category: request.category,
    });

    if (error) return fail("rpc_error", error.message, error.code ?? undefined);
    return { ok: true, expenseId: (data as string) ?? (request.expenseId as string), unchanged: false };
  }

  const plan = planSplit({
    currency,
    amount: request.amount,
    splitType: request.splitType,
    participants: request.participants.map((participant) => ({
      userId: participant.userId,
      weight: participant.weight,
    })),
    exactAmounts: request.participants
      .filter((participant) => participant.amount !== undefined)
      .map((participant) => ({
        userId: participant.userId,
        amount: participant.amount as string,
      })),
  });

  if (!plan.ok) return fail("refused", plan.message);

  const splitsPayload = plan.splits.map((split) => ({
    user_id: split.userId,
    amount: split.amount,
    ...(split.shares !== undefined ? { shares: split.shares } : {}),
    ...(split.percentage !== undefined ? { percentage: split.percentage } : {}),
  }));

  const total = fromMinorUnits(plan.totalMinor, currency);

  const { data, error } = request.expenseId
    ? await supabase.rpc("edit_expense_custom_split", {
        _expense_id: request.expenseId,
        _name: request.name,
        _amount: total,
        _paid_by: request.paidBy,
        _splits: splitsPayload,
        _split_type: request.splitType,
        _category: request.category,
      })
    : await supabase.rpc("add_expense_custom_split", {
        _group_id: request.groupId,
        _name: request.name,
        _amount: total,
        _paid_by: request.paidBy,
        _splits: splitsPayload,
        _split_type: request.splitType,
        _category: request.category,
      });

  if (error) return fail("rpc_error", error.message, error.code ?? undefined);

  return { ok: true, expenseId: (data as string) ?? (request.expenseId as string), unchanged: false };
}
