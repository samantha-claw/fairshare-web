-- [DB] Rollback for 20261212290000_deleted_account_guards.sql.
--
-- Drops the four triggers and the two functions, returning the schema to the state before the guard:
-- a deleted profile can be re-added to a group and named in a new expense again. No data is touched in
-- either direction - the guard only ever refused writes, it never rewrote a row.

DROP TRIGGER IF EXISTS trg_group_members_no_deleted_account ON public.group_members;
DROP TRIGGER IF EXISTS trg_expenses_no_deleted_payer ON public.expenses;
DROP TRIGGER IF EXISTS trg_expense_splits_no_deleted_account ON public.expense_splits;
DROP TRIGGER IF EXISTS trg_settlements_no_deleted_account ON public.settlements;

DROP FUNCTION IF EXISTS public.trg_reject_deleted_participant();
DROP FUNCTION IF EXISTS public.assert_account_not_deleted(uuid, text);
