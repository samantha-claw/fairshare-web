-- [DB] #56: bring every stored expense's splits back to summing to its amount, so the RFC #1
-- invariant trigger can be added without turning 16 rows into rows nobody can edit.
--
-- WHAT THE DEFECT IS
--
-- 16 of the 523 expenses in the dev copy have splits that do not sum to the expense amount. All 16
-- are off by exactly one cent (11 short by 0.01, 5 over by 0.01) and all 16 are USD, across two
-- groups. They exist because the write path allows it: add_expense_custom_split and
-- edit_expense_custom_split both accept a split total within 0.02 of the amount, and the
-- percentage branch of the UI rounds each share independently and never distributes the remainder
-- (#35). Once a deferred commit-time trigger asserts SUM(expense_splits.amount) = expenses.amount,
-- every edit of one of those rows fails at commit, because edit_expense_custom_split deletes every
-- split and re-inserts them in one transaction.
--
-- THE RULE (agreed in #53, restated in #56)
--
-- The stored expenses.amount is the truth - it is what the user saw and what the receipt says - so
-- the splits move and the amount never does. The splits are recomputed by largest remainder with
-- the EXISTING split amounts as weights, because expense_splits.percentage is never written by
-- either RPC (both insert only expense_id, user_id, amount), so the original percentages for these
-- rows do not exist. Ties go to the lower user_id, the same tie-break the money module uses, so the
-- result is the same on every machine.
--
-- The effect on the dev copy: 49 split rows in scope, 11 move up one cent, 5 move down one cent,
-- 33 do not move, and no row moves by more than one cent. Both groups' split totals rise by 0.03,
-- which is the point - the splits have to meet the amounts, so "per group the split total is
-- unchanged" (#56 acceptance item 2) cannot hold and is not attempted. What holds is that every
-- expense's splits sum to its amount exactly.
--
-- WHY A FUNCTION AND NOT 16 HARDCODED UPDATES
--
-- The repair is written as a function over the predicate (splits do not sum to the amount) rather
-- than as 16 literal ids, so it is correct on any copy of the database, it is idempotent (once a
-- row sums correctly it is out of scope), and it does not rot when the dev copy is refreshed. The
-- migration calls it once. It is SECURITY DEFINER with a pinned search_path and is not executable
-- by anon or authenticated: a global money rewrite is not something an app user may invoke.
--
-- WHAT IT DELIBERATELY DOES NOT DO
--
-- It does not touch public.balances. That table is maintained incrementally by
-- update_balances_on_split on INSERT of a split and is never read by any RPC (get_group_balances
-- computes from the splits), and it is already wrong for 47 of its 58 rows because nothing reverses
-- a split edit or delete (#15). Hand-adjusting it by a cent here would hide that and would make #15
-- harder to prove. #15 rebuilds it from the splits, which this change makes exact.
--
-- ROLLBACK
--
-- supabase/rollback/20261212120000_remediate_split_sums.rollback.sql carries the exact pre-image of
-- the 49 rows this changes in the dev copy and restores them. It must be run before the invariant
-- trigger migration is applied, or after it has been rolled back: restoring a mismatch under the
-- trigger fails at commit, which is the correct behaviour.

CREATE OR REPLACE FUNCTION public.remediate_split_sums()
RETURNS TABLE (
  expense_id uuid,
  split_id uuid,
  user_id uuid,
  old_amount numeric,
  new_amount numeric
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', pg_temp
AS $function$
DECLARE
  v_orphans bigint;
  v_negative bigint;
BEGIN
  -- An expense with no splits at all cannot be repaired proportionally: there is no weight to
  -- allocate by, and inventing an equal split would invent members who were never on the expense.
  -- Refuse loudly instead of leaving a row the trigger will later lock.
  SELECT count(*) INTO v_orphans
  FROM public.expenses e
  WHERE e.amount <> 0
    AND NOT EXISTS (SELECT 1 FROM public.expense_splits s WHERE s.expense_id = e.id);

  IF v_orphans > 0 THEN
    RAISE EXCEPTION 'remediate_split_sums: % expense(s) have no splits at all and cannot be reallocated', v_orphans;
  END IF;

  -- Negative amounts would make integer division truncate toward zero and break the remainder
  -- arithmetic. The write path rejects them; this refuses to guess if one exists anyway.
  SELECT count(*) INTO v_negative
  FROM public.expenses e
  WHERE e.amount < 0;

  IF v_negative > 0 THEN
    RAISE EXCEPTION 'remediate_split_sums: % expense(s) have a negative amount', v_negative;
  END IF;

  RETURN QUERY
  WITH bad AS (
    SELECT e.id AS bad_expense_id,
           round(e.amount * 100)::bigint AS total_minor
    FROM public.expenses e
    LEFT JOIN public.expense_splits s ON s.expense_id = e.id
    GROUP BY e.id, e.amount
    HAVING COALESCE(SUM(s.amount), 0) <> e.amount
  ),
  raw AS (
    SELECT b.bad_expense_id,
           b.total_minor,
           s.id AS raw_split_id,
           s.user_id AS raw_user_id,
           s.amount AS raw_old_amount,
           round(s.amount * 100)::bigint AS raw_weight
    FROM bad b
    JOIN public.expense_splits s ON s.expense_id = b.bad_expense_id
  ),
  norm AS (
    -- An expense whose splits are all zero has no proportional weight; fall back to an equal split
    -- rather than dividing by zero.
    SELECT r.*,
           sum(r.raw_weight) OVER (PARTITION BY r.bad_expense_id) AS weight_total,
           count(*) OVER (PARTITION BY r.bad_expense_id) AS row_count
    FROM raw r
  ),
  weighted AS (
    -- The casts to bigint are load-bearing: sum(bigint) is numeric in PostgreSQL, so without them the
    -- share arithmetic below is numeric division and produces 1833.3333 instead of the whole minor
    -- unit 1833, which then rounds straight back to the value it was meant to change.
    SELECT n.bad_expense_id,
           n.total_minor,
           n.raw_split_id,
           n.raw_user_id,
           n.raw_old_amount,
           (CASE WHEN n.weight_total = 0 THEN 1::bigint ELSE n.raw_weight END)::bigint AS weight,
           (CASE WHEN n.weight_total = 0 THEN n.row_count ELSE n.weight_total END)::bigint AS weight_sum
    FROM norm n
  ),
  alloc AS (
    SELECT w.*,
           (w.total_minor * w.weight) / w.weight_sum AS base_minor,
           (w.total_minor * w.weight) % w.weight_sum AS remainder,
           w.total_minor - (sum((w.total_minor * w.weight) / w.weight_sum)
             OVER (PARTITION BY w.bad_expense_id))::bigint AS leftover
    FROM weighted w
  ),
  ranked AS (
    SELECT a.*,
           row_number() OVER (
             PARTITION BY a.bad_expense_id
             ORDER BY a.remainder DESC, a.raw_user_id ASC
           ) AS rank
    FROM alloc a
  ),
  final AS (
    SELECT r.bad_expense_id,
           r.raw_split_id,
           r.raw_user_id,
           r.raw_old_amount,
           ((r.base_minor + CASE WHEN r.rank <= r.leftover THEN 1 ELSE 0 END))::numeric / 100
             AS computed_amount
    FROM ranked r
  ),
  changed AS (
    UPDATE public.expense_splits s
    SET amount = f.computed_amount
    FROM final f
    WHERE s.id = f.raw_split_id
      AND s.amount <> f.computed_amount
    RETURNING s.id
  )
  SELECT f.bad_expense_id,
         f.raw_split_id,
         f.raw_user_id,
         f.raw_old_amount,
         f.computed_amount
  FROM final f
  JOIN changed c ON c.id = f.raw_split_id
  ORDER BY f.bad_expense_id, f.raw_user_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.remediate_split_sums() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.remediate_split_sums() FROM anon;
REVOKE ALL ON FUNCTION public.remediate_split_sums() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.remediate_split_sums() TO service_role;

-- The repair itself. Idempotent: on a database where every expense already sums correctly this
-- changes nothing and reports nothing.
SELECT public.remediate_split_sums();
