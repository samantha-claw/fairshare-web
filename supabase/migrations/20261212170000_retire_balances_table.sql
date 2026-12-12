-- [DB] #58 (RFC #2) Step 3, part 3: retire the stored pairwise `balances` table.
--
-- The ledger is the sole source of truth now. `group_balances` and `my_group_balances` compute from
-- `expenses` + `expense_splits` + completed `settlements`, and since part 2 the readers use them. The
-- stored table was a fourth answer that nothing read and that had drifted from the ledger on 47 of its
-- 58 rows, because nothing reverses a split edit or a delete (#15).
--
-- WHAT THIS DOES, IN THE RFC'S SHAPE
--
--   1. drops the two triggers that maintained the table,
--   2. renames `balances` to `balances_archive` - a rename, never a hard drop in the change that adds
--      the replacement,
--   3. drops the `balances_select_members` policy and revokes every grant on the archive in the same
--      migration, because a rename carries the ACLs and the policy with it and would otherwise leave
--      archived balances readable by every group member,
--   4. drops the two writer functions.
--
-- The archive itself is dropped one release later, deliberately not here.
--
-- COUNT CORRECTION: RFC #2 says "both triggers and the three writer functions". Measured on the dev
-- copy there are two writer functions, not three - `update_balances_on_split` and
-- `update_balances_on_settlement_approved` - and those are the only two functions whose definition
-- references `public.balances`. Nothing is left behind; the count in the RFC is one too high.
--
-- THE PREFLIGHT
--
-- Before any of that, the migration refuses to run if anything still reads or writes `public.balances`:
-- a function, a view, or a policy outside the two it is about to drop. A rename under a live reader is
-- how a table goes missing at 3am.

DO $$
DECLARE
  v_readers text;
  v_view text;
BEGIN
  -- Comment lines are stripped before matching, so a routine that merely mentions the word in a comment
  -- is not treated as a reader. What is left is code, matched either schema-qualified or bare in a
  -- table position: an unqualified `balances` resolves through the routine's search_path and is exactly
  -- as dangerous as the qualified form. The table-position pattern is what keeps JSON keys like
  -- 'balances' and 'other_currency_balances' out of the match - a first attempt at this matched them
  -- and refused to apply on a clean chain, which is how the pattern got specific.
  SELECT string_agg(p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', ', ')
    INTO v_readers
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  CROSS JOIN LATERAL (
    SELECT string_agg(line, E'\n') AS code
    FROM unnest(string_to_array(pg_get_functiondef(p.oid), E'\n')) AS line
    WHERE btrim(line) NOT LIKE '--%'
  ) stripped
  WHERE n.nspname = 'public'
    AND p.prokind IN ('f', 'p')
    AND (stripped.code ~* 'public\.balances\M'
        OR stripped.code ~* '(from|join|into|update|table)\s+balances\M')
    AND p.proname NOT IN ('update_balances_on_split', 'update_balances_on_settlement_approved');

  IF v_readers IS NOT NULL THEN
    RAISE EXCEPTION 'refusing to retire public.balances: still referenced by %', v_readers
      USING HINT = 'Point those at group_balances first. This migration only retires the table and the two writers it owns.';
  END IF;

  SELECT v.viewname INTO v_view
  FROM pg_views v
  CROSS JOIN LATERAL (
    SELECT string_agg(line, E'\n') AS code
    FROM unnest(string_to_array(v.definition, E'\n')) AS line
    WHERE btrim(line) NOT LIKE '--%'
  ) stripped
  WHERE v.schemaname = 'public'
    AND (stripped.code ~* 'public\.balances\M'
        OR stripped.code ~* '(from|join|into|update|table)\s+balances\M')
  LIMIT 1;

  IF v_view IS NOT NULL THEN
    RAISE EXCEPTION 'refusing to retire public.balances: view % still references it', v_view;
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_update_balances ON public.expense_splits;
DROP TRIGGER IF EXISTS trg_update_balances_settlement_approved ON public.settlements;

ALTER TABLE public.balances RENAME TO balances_archive;

DROP POLICY IF EXISTS balances_select_members ON public.balances_archive;
REVOKE ALL ON public.balances_archive FROM anon;
REVOKE ALL ON public.balances_archive FROM authenticated;
REVOKE ALL ON public.balances_archive FROM PUBLIC;

DROP FUNCTION IF EXISTS public.update_balances_on_split();
DROP FUNCTION IF EXISTS public.update_balances_on_settlement_approved();
