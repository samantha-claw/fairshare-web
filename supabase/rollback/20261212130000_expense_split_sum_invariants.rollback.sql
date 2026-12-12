-- [DB] rollback for 20261212130000_expense_split_sum_invariants.sql
--
-- Removes the two deferred invariant triggers and the expense-currency update guard, and nothing
-- else. After this the write paths are back to the 0.02 tolerance they had in the RPCs, and an
-- expense's currency can be changed again by anything that can update the row.
--
-- The splits are not touched: the remediation that made them exact is a separate migration with its
-- own rollback, and this file must not undo it. Rolling back both, in this order, leaves the dev copy
-- as it was before Stage 2B Step 2.

DROP TRIGGER IF EXISTS trg_guard_expense_currency_update ON public.expenses;
DROP TRIGGER IF EXISTS trg_expense_amount_matches_splits ON public.expenses;
DROP TRIGGER IF EXISTS trg_expense_splits_sum_matches_amount ON public.expense_splits;

DROP FUNCTION IF EXISTS public.guard_expense_currency_update();
DROP FUNCTION IF EXISTS public.assert_expense_splits_match_amount();
