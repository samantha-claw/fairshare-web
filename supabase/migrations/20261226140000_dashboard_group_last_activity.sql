-- [DB] #171: the dashboard range selector filters on a group's activity, so the reader reports it.
--
-- WHAT THE SELECTOR DID. `app/[locale]/dashboard/page.tsx` filtered the group list on
-- `group.created_at`, so "Last 7 days" meant *groups created in the last 7 days*: a group used every
-- day for a year dropped off under the default range, and a group created yesterday with nothing in it
-- appeared. #154 split that out rather than change meaning inside a labelling fix; LEAD assigned the
-- semantics here from API's spec (team room, 2554/2555), and this migration is the reader half.
--
-- WHY THE NUMBER COMES FROM HERE AND NOT FROM THE LIST THE CALLER ALREADY HAS. The tempting fix is to
-- derive each group's newest activity on the client from `recent_expenses`, which this function also
-- returns. That list is capped (`ORDER BY e.created_at DESC LIMIT 8` below - the cap is the point, not
-- its size), so a group whose last expense has fallen off the end would read as inactive and vanish
-- from the dashboard. That is the same defect as creation-date filtering with a longer fuse; the fix
-- that cannot express it is to report the time per group from the table that holds it.
--
-- WHAT CHANGES. One key on each `groups` row: `last_activity_at`. Nothing else in the payload moves -
-- the key is additive, so a client that ignores it keeps exactly today's behaviour, and the returned
-- column set, the signature, the volatility/security attributes and the search_path pin are unchanged.
-- The change is deliberately small enough to be checked as a diff: strip the two added blocks from the
-- body below and what remains is the 20261221200000 definition byte for byte, which
-- `tests/dashboard-group-last-activity.test.ts` asserts.
--
-- This is a full restatement of the body from `20261221200000_dashboard_expense_recorded_currency.sql`,
-- the last migration to define the function, because CREATE OR REPLACE takes a whole body and a partial
-- copy would silently revert every migration between the baseline and now.
--
-- WHICH TIMESTAMPS, AND WHY NOT THE NEARER ONES. `expenses.created_at`, not `expenses.expense_date`:
-- `expense_date` is the day the user says the money was spent and can be backdated arbitrarily, while
-- this is about when the group's record changed - and it is the column the recent list orders by, so
-- the two cannot disagree. `settlements.created_at`, not `settled_at`: `settled_at` is stamped when the
-- recipient confirms (`respond_to_settlement`), so it moves forward on an answer and would report a
-- group as active later than the row that made it active. A settlement counts whatever its status,
-- because a rejection is a later answer about a record that was still made; excluding it would let one
-- member's answer erase the other member's activity.
--
-- GREATEST AND NULLS, PROVEN RATHER THAN ARGUED. `GREATEST` ignores NULL arguments and returns NULL
-- only when every argument is NULL. `groups.created_at` is NOT NULL, so the expression cannot be NULL
-- for any group. The three shapes that would expose a mistake - a group with no expenses, a group whose
-- only activity is a settlement, and a group with neither - are each asserted in
-- `supabase/tests/dashboard_group_last_activity.sql`, together with a settlement newer than the newest
-- expense and a rejected settlement.
--
-- COST, MEASURED. The expense side was already an index-only backward scan on
-- `idx_expenses_group_created` (group_id, created_at DESC): one row, four buffers. The settlement side
-- had no (group_id, created_at) index, so `max(created_at)` read every row of that group and at one
-- group's share of the table the planner chose a sequential scan - on a 20,000-row settlements table,
-- 409 buffers and 3.1 ms for the group, against 3 buffers and 0.021 ms with the index created below.
-- The index is part of this migration because the reader would otherwise cost a scan per group on
-- every dashboard load. The numbers are in the PR.
--
-- ROLLBACK restores the 20261221200000 body verbatim and drops the index. What that does to the app:
-- the client filter has no field to read and falls back to `created_at`, which is the defect coming
-- back, so the app change ships back with this migration.

CREATE INDEX IF NOT EXISTS idx_settlements_group_created
  ON public.settlements USING btree (group_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.get_dashboard_data()
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_profile JSON;
  v_groups JSON;
  v_recent JSON;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  -- Profile
  SELECT json_build_object(
    'display_name', COALESCE(display_name, 'User'),
    'avatar_url', COALESCE(avatar_url, '')
  ) INTO v_profile
  FROM profiles WHERE id = v_uid;

  -- Groups with balances. One definition, read once per group, and the caller's row in the group's
  -- own currency bucket: never a sum across currencies, which is the rule RFC #2 sets.
  WITH active_groups AS (
    SELECT g.id, g.name, g.currency, g.owner_id, g.created_at
    FROM group_members gm
    JOIN groups g ON g.id = gm.group_id
    WHERE gm.user_id = v_uid AND gm.left_at IS NULL
  ),
  -- A group the caller has left is still listed while it holds money for them. Leaving requires a zero
  -- balance, so a non-zero one can only come from an edit to a pre-leave expense; that member has to be
  -- able to see the balance and settle it, which is the "reappears in the balance and settle list" half
  -- of the soft-leave design in docs/DECISIONS.md.
  left_groups AS (
    SELECT g.id, g.name, g.currency, g.owner_id, g.created_at
    FROM group_members gm
    JOIN groups g ON g.id = gm.group_id
    WHERE gm.user_id = v_uid
      AND gm.left_at IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.group_balances(g.id) gb
        WHERE gb.user_id = v_uid
          AND (gb.net_balance <> 0 OR gb.total_paid <> 0 OR gb.total_owed <> 0)
      )
  ),
  user_groups AS (
    SELECT * FROM active_groups
    UNION
    SELECT * FROM left_groups
  )
  SELECT COALESCE(json_agg(json_build_object(
    'group_id', ug.id,
    'group_name', ug.name,
    'currency', ug.currency,
    'owner_id', ug.owner_id,
    'created_at', ug.created_at,
    -- #171: the range selector filters the list on activity, so the reader reports it per group.
    -- Greatest of the group's newest expense, newest settlement and its own creation, so the
    -- client compares one timestamp and a group with neither still reports a time.
    'last_activity_at', la.last_activity_at,
    'net_balance', COALESCE(b.net_balance, 0),
    -- Additive, so the row shape the app already reads is untouched. A legacy group can hold money in
    -- more than one currency; those buckets cannot be summed into net_balance, so they are reported
    -- beside it and the card can render them with their own symbol (#117).
    'other_currency_balances', COALESCE(oc.balances, '[]'::json)
  ) ORDER BY ug.created_at DESC), '[]'::json)
  INTO v_groups
  FROM user_groups ug
  -- Two index-only backward scans per group (one row each), not a scan of either table: the expense
  -- side already had (group_id, created_at DESC), the settlement side gets one in this migration.
  LEFT JOIN LATERAL (
    SELECT GREATEST(
             (SELECT max(e.created_at) FROM public.expenses e WHERE e.group_id = ug.id),
             (SELECT max(s.created_at) FROM public.settlements s WHERE s.group_id = ug.id),
             ug.created_at
           ) AS last_activity_at
  ) la ON true
  LEFT JOIN LATERAL (
    SELECT gb.net_balance
    FROM public.group_balances(ug.id) gb
    WHERE gb.user_id = v_uid AND gb.currency = ug.currency
  ) b ON true
  LEFT JOIN LATERAL (
    SELECT json_agg(
             json_build_object('currency', gb.currency, 'net_balance', gb.net_balance)
             ORDER BY gb.currency
           ) AS balances
    FROM public.group_balances(ug.id) gb
    WHERE gb.user_id = v_uid
      AND gb.currency <> ug.currency
      AND (gb.net_balance <> 0 OR gb.total_paid <> 0 OR gb.total_owed <> 0)
  ) oc ON true;

  -- Recent expenses
  SELECT COALESCE(json_agg(row_to_json(t)), '[]'::json) INTO v_recent FROM (
    SELECT
      e.id, e.name, e.amount, e.created_at, e.group_id, e.currency,
      json_build_object(
        'display_name', COALESCE(p.display_name, 'Unknown'),
        'avatar_url', COALESCE(p.avatar_url, '')
      ) as paid_by_profile,
      json_build_object('name', g.name, 'currency', g.currency) as expense_group
    FROM expenses e
    JOIN profiles p ON p.id = e.paid_by
    JOIN groups g ON g.id = e.group_id
    WHERE e.group_id IN (
      SELECT group_id FROM group_members WHERE user_id = v_uid AND left_at IS NULL
    )
    ORDER BY e.created_at DESC
    LIMIT 8
  ) t;

  RETURN json_build_object(
    'profile', v_profile,
    'groups', v_groups,
    'recent_expenses', v_recent
  );
END;
$function$;
