-- [DB] #58 (RFC #2) Step 3, part 2: the readers use the one definition.
--
-- `get_group_balances` and `get_dashboard_data` were the last two places still computing balances
-- themselves, and both summed every completed settlement with no currency filter. They now read
-- `group_balances`, which places each settlement in its own bucket. `get_group_details` already called
-- `get_group_balances` and needs no change: it inherits the fix.
--
-- SIGNATURES ARE UNCHANGED, deliberately. The app is not edited in this lane, so the readers keep the
-- exact column list and JSON shape they had. What changes is where the numbers come from.
--
-- ONE CONSEQUENCE, STATED RATHER THAN HIDDEN: these readers return the group's own currency bucket,
-- because their shape has no currency column and summing buckets is the one thing RFC #2 forbids. A
-- legacy group holding a second currency shows only its current-currency position through these two
-- readers until the UI consumes `group_balances` directly, which is #117. The complete per-currency
-- view is available from `group_balances` and `my_group_balances` today.
--
-- BEHAVIOUR THAT DOES NOT CHANGE: a caller who is not in the group gets no rows from
-- `get_group_balances`, exactly as before, rather than the error `group_balances` raises for an
-- outsider. The membership question is answered before delegating.

CREATE OR REPLACE FUNCTION public.get_group_balances(_group_id uuid)
 RETURNS TABLE(user_id uuid, display_name text, avatar_url text, total_paid numeric, total_owed numeric, net_balance numeric)
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid      uuid := auth.uid();
  v_currency text;
BEGIN
  -- Same behaviour as the version this replaces: a caller who is not in the group gets no rows rather
  -- than an error, and an unknown group gets no rows either. The guard lives in group_balances, which
  -- raises; here the membership question is answered first so the shape of the answer does not change.
  IF v_uid IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = _group_id AND gm.user_id = v_uid
  ) THEN
    RETURN;
  END IF;

  SELECT g.currency INTO v_currency FROM public.groups g WHERE g.id = _group_id;
  IF v_currency IS NULL THEN
    RETURN;
  END IF;

  -- One definition, one bucket: the group's own currency. A legacy group's other buckets are served by
  -- group_balances itself, which is currency-complete; summing them here is the one thing RFC #2
  -- forbids, and inventing a currency column here would change a signature the app depends on.
  RETURN QUERY
  SELECT b.user_id, b.display_name, b.avatar_url, b.total_paid, b.total_owed, b.net_balance
  FROM public.group_balances(_group_id) b
  WHERE b.currency = v_currency;
END;
$function$;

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
  WITH user_groups AS (
    SELECT g.id, g.name, g.currency, g.owner_id, g.created_at
    FROM group_members gm
    JOIN groups g ON g.id = gm.group_id
    WHERE gm.user_id = v_uid
  )
  SELECT COALESCE(json_agg(json_build_object(
    'group_id', ug.id,
    'group_name', ug.name,
    'currency', ug.currency,
    'owner_id', ug.owner_id,
    'created_at', ug.created_at,
    'net_balance', COALESCE(b.net_balance, 0)
  ) ORDER BY ug.created_at DESC), '[]'::json)
  INTO v_groups
  FROM user_groups ug
  LEFT JOIN LATERAL (
    SELECT gb.net_balance
    FROM public.group_balances(ug.id) gb
    WHERE gb.user_id = v_uid AND gb.currency = ug.currency
  ) b ON true;

  -- Recent expenses
  SELECT COALESCE(json_agg(row_to_json(t)), '[]'::json) INTO v_recent FROM (
    SELECT
      e.id, e.name, e.amount, e.created_at, e.group_id,
      json_build_object(
        'display_name', COALESCE(p.display_name, 'Unknown'),
        'avatar_url', COALESCE(p.avatar_url, '')
      ) as paid_by_profile,
      json_build_object('name', g.name) as expense_group
    FROM expenses e
    JOIN profiles p ON p.id = e.paid_by
    JOIN groups g ON g.id = e.group_id
    WHERE e.group_id IN (
      SELECT group_id FROM group_members WHERE user_id = v_uid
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
$function$
