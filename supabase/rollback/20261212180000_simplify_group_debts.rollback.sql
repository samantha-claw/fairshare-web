-- [DB] rollback for 20261212180000_simplify_group_debts.sql
--
-- Drops the simplifier. Nothing calls it yet on main, so removing it restores the state before this
-- migration exactly: the settle tab and the PDF go back to whatever they were doing, which is the
-- browser-side `lib/debt-simplifier.ts` until [UI] switches them.

DROP FUNCTION IF EXISTS public.simplify_group_debts(uuid);
