-- [DB] #58 (RFC #2, Option A) Step 3, part 1: one definition of a group's balances, and the currency
-- column the buckets need.
--
-- WHY THIS EXISTS
--
-- Balances were computed in three places that disagreed: `get_group_balances` for a group,
-- `get_dashboard_data` and `get_group_details` each recomputed them, and the stored `balances` table
-- was a fourth answer that nothing read and that had drifted from the ledger on 47 of its 58 rows.
-- RFC #2 replaced all of it with one definition over the ledger - `expenses` + `expense_splits` +
-- completed `settlements` - which is what this migration adds.
--
-- WHAT IT ADDS
--
--   public.group_balances(_group_id)      one net balance per participant per currency, for one group
--   public.my_group_balances()            the same, for every group the caller belongs to, so the
--                                         dashboard does not become N+1 when it is rewired
--   settlements.currency                  the buckets need it; stamped from the group currency
--
-- SHAPE
--
-- The columns are the ones `get_group_balances` already returned - `user_id`, `display_name`,
-- `avatar_url`, `total_paid`, `total_owed`, `net_balance` - plus `currency`, so the UI diff is zero
-- when the readers switch over in the next change.
--
-- PARTICIPANTS, NOT MEMBERS
--
-- The old function built its list from `group_members`, which is why removing a member made their
-- debt vanish (#90). The participant set here is membership rows UNION payers UNION split owners
-- UNION settlement parties, so someone who has left, or who paid for an expense in a group they are
-- not in, still appears and the group's nets still sum to zero. That property is asserted in the
-- test file per bucket.
--
-- FUNCTION, NOT A security_invoker VIEW
--
-- RFC #2 allows either. A view would be filtered by the RLS policies on `expenses` and
-- `expense_splits`, which are membership-based: a departed member would lose sight of their own
-- splits even though the group's nets still depend on those rows, and a non-member payer would not
-- appear at all. A SECURITY DEFINER function with an explicit guard can build the participant set
-- from the ledger and still refuse anyone who is not a member of the group. The guard is the first
-- thing it does, and `anon` cannot execute it.
--
-- CURRENCY
--
-- Nets are per (group, currency) and are never summed across currencies. A group's expenses are
-- forced onto the group's currency by `validate_expense_currency`, but legacy rows can carry another
-- one, so each bucket is its own block and the UI shows one per currency. `settlements` had no
-- currency at all, which made a settlement impossible to place in a bucket; it gets one here, with
-- the existing rows backfilled from their group's current currency. That backfill is a guess for any
-- settlement made in a group that has since changed currency, and it is labelled as one.
--
-- SETTLEMENT STATUS
--
-- Only `completed` settlements move money. `pending` and `rejected` do not, which is the same rule
-- the #28 settlement RPCs enforce on the write side.

-- ─── settlements.currency ────────────────────────────────────────────────────────────────────────

ALTER TABLE public.settlements
  ADD COLUMN IF NOT EXISTS currency text;

-- Backfill from the group's current currency. A guess, and labelled as one: a settlement made before
-- a group-currency change cannot be recovered from the row, so the group's present currency is the
-- best available answer and the only one that keeps the buckets coherent.
UPDATE public.settlements s
SET currency = g.currency
FROM public.groups g
WHERE g.id = s.group_id
  AND s.currency IS NULL;

ALTER TABLE public.settlements
  ALTER COLUMN currency SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.settlements'::regclass
      AND conname = 'settlements_currency_format'
  ) THEN
    ALTER TABLE public.settlements
      ADD CONSTRAINT settlements_currency_format CHECK (currency ~ '^[A-Z]{3}$');
  END IF;
END $$;

-- A settlement's currency is stamped from its group at creation, the same way an expense's is. A
-- trigger rather than a change to `create_settlement`, because settlements can also be written through
-- the #28 RPC and through a direct insert, and both must land in the same bucket. The column is NOT
-- NULL, so nothing can be written without one.
CREATE OR REPLACE FUNCTION public.set_settlement_currency()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', pg_temp
AS $function$
BEGIN
  IF NEW.currency IS NULL THEN
    SELECT g.currency INTO NEW.currency
    FROM public.groups g
    WHERE g.id = NEW.group_id;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_settlement_currency() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_settlement_currency() FROM anon;
REVOKE ALL ON FUNCTION public.set_settlement_currency() FROM authenticated;

DROP TRIGGER IF EXISTS trg_set_settlement_currency ON public.settlements;
CREATE TRIGGER trg_set_settlement_currency
  BEFORE INSERT ON public.settlements
  FOR EACH ROW
  EXECUTE FUNCTION public.set_settlement_currency();

-- ─── the one definition, for one group ──────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.group_balances(_group_id uuid)
RETURNS TABLE (
  user_id uuid,
  display_name text,
  avatar_url text,
  total_paid numeric,
  total_owed numeric,
  net_balance numeric,
  currency text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', pg_temp
AS $function$
DECLARE
  v_caller uuid := auth.uid();
  v_allowed boolean;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  -- The guard: a member of this group, or its owner. Anyone else learns nothing, not even whether
  -- the group exists.
  SELECT EXISTS (
    SELECT 1
    FROM public.group_members gm
    WHERE gm.group_id = _group_id AND gm.user_id = v_caller
    UNION ALL
    SELECT 1
    FROM public.groups g
    WHERE g.id = _group_id AND g.owner_id = v_caller
  ) INTO v_allowed;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'You are not a member of this group' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH participants AS (
    SELECT gm.user_id AS pid FROM public.group_members gm WHERE gm.group_id = _group_id
    UNION
    SELECT e.paid_by FROM public.expenses e WHERE e.group_id = _group_id
    UNION
    SELECT es.user_id
    FROM public.expense_splits es
    JOIN public.expenses e ON e.id = es.expense_id
    WHERE e.group_id = _group_id
    UNION
    SELECT s.from_user FROM public.settlements s
    WHERE s.group_id = _group_id AND s.status = 'completed'
    UNION
    SELECT s.to_user FROM public.settlements s
    WHERE s.group_id = _group_id AND s.status = 'completed'
  ),
  paid AS (
    SELECT e.paid_by AS pid, e.currency AS cur, SUM(e.amount) AS total
    FROM public.expenses e
    WHERE e.group_id = _group_id
    GROUP BY 1, 2
  ),
  owed AS (
    SELECT es.user_id AS pid, e.currency AS cur, SUM(es.amount) AS total
    FROM public.expense_splits es
    JOIN public.expenses e ON e.id = es.expense_id
    WHERE e.group_id = _group_id
    GROUP BY 1, 2
  ),
  settled_out AS (
    SELECT s.from_user AS pid, s.currency AS cur, SUM(s.amount) AS total
    FROM public.settlements s
    WHERE s.group_id = _group_id AND s.status = 'completed'
    GROUP BY 1, 2
  ),
  settled_in AS (
    SELECT s.to_user AS pid, s.currency AS cur, SUM(s.amount) AS total
    FROM public.settlements s
    WHERE s.group_id = _group_id AND s.status = 'completed'
    GROUP BY 1, 2
  ),
  -- Every currency that appears in the group, plus the group's own, so a group with no expenses yet
  -- still shows its members in the right bucket rather than nothing at all.
  currencies AS (
    SELECT g.currency AS cur FROM public.groups g WHERE g.id = _group_id
    UNION
    SELECT cur FROM paid
    UNION
    SELECT cur FROM owed
    UNION
    SELECT cur FROM settled_out
    UNION
    SELECT cur FROM settled_in
  )
  SELECT
    pt.pid,
    COALESCE(pr.display_name, pr.username, 'User'),
    pr.avatar_url,
    COALESCE(pd.total, 0),
    COALESCE(ow.total, 0),
    COALESCE(pd.total, 0) - COALESCE(ow.total, 0)
      + COALESCE(so.total, 0) - COALESCE(si.total, 0),
    c.cur
  FROM participants pt
  CROSS JOIN currencies c
  LEFT JOIN public.profiles pr ON pr.id = pt.pid
  LEFT JOIN paid pd ON pd.pid = pt.pid AND pd.cur = c.cur
  LEFT JOIN owed ow ON ow.pid = pt.pid AND ow.cur = c.cur
  LEFT JOIN settled_out so ON so.pid = pt.pid AND so.cur = c.cur
  LEFT JOIN settled_in si ON si.pid = pt.pid AND si.cur = c.cur
  WHERE COALESCE(pd.total, 0) <> 0
     OR COALESCE(ow.total, 0) <> 0
     OR COALESCE(so.total, 0) <> 0
     OR COALESCE(si.total, 0) <> 0
     OR c.cur = (SELECT g2.currency FROM public.groups g2 WHERE g2.id = _group_id)
  ORDER BY c.cur, pt.pid;
END;
$function$;

-- ─── the same definition, for every group the caller is in ──────────────────────────────────────

CREATE OR REPLACE FUNCTION public.my_group_balances()
RETURNS TABLE (
  group_id uuid,
  user_id uuid,
  display_name text,
  avatar_url text,
  total_paid numeric,
  total_owed numeric,
  net_balance numeric,
  currency text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', pg_temp
AS $function$
DECLARE
  v_caller uuid := auth.uid();
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  -- The set-returning form exists so the dashboard can read every group in one call instead of one
  -- call per group. It returns the same rows the per-group function would, for the caller's groups
  -- only, so it needs no separate guard beyond that scope.
  RETURN QUERY
  SELECT mine.id,
         gb.user_id,
         gb.display_name,
         gb.avatar_url,
         gb.total_paid,
         gb.total_owed,
         gb.net_balance,
         gb.currency
  FROM (
    SELECT g.id
    FROM public.groups g
    WHERE g.owner_id = v_caller
       OR EXISTS (
         SELECT 1 FROM public.group_members gm
         WHERE gm.group_id = g.id AND gm.user_id = v_caller
       )
  ) mine
  CROSS JOIN LATERAL public.group_balances(mine.id) gb;
END;
$function$;

-- ─── grants, Stage 2A shape ─────────────────────────────────────────────────────────────────────

REVOKE ALL ON FUNCTION public.group_balances(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.group_balances(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.group_balances(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.my_group_balances() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.my_group_balances() FROM anon;
GRANT EXECUTE ON FUNCTION public.my_group_balances() TO authenticated;
