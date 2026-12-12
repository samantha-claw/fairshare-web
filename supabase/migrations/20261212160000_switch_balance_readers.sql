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
  -- forbids, and inventing a currency column here would change a signature the app depends on. The
  -- complete per-currency view reaches the app through `balances_by_currency` in get_group_details and
  -- `other_currency_balances` in get_dashboard_data, both additive.
  RETURN QUERY
  SELECT b.user_id, b.display_name, b.avatar_url, b.total_paid, b.total_owed, b.net_balance
  FROM public.group_balances(_group_id) b
  WHERE b.currency = v_currency;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_group_details(p_group_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_result JSON;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  -- Verify membership
  IF NOT EXISTS (
    SELECT 1 FROM group_members
    WHERE group_id = p_group_id AND user_id = v_uid
  ) THEN
    RAISE EXCEPTION 'Not a member of this group';
  END IF;

  SELECT json_build_object(
    'group', (
      SELECT row_to_json(g) FROM (
        SELECT id, name, description, owner_id, currency, created_at, invite_token
        FROM groups WHERE id = p_group_id
      ) g
    ),
    'members', (
      SELECT COALESCE(json_agg(row_to_json(m)), '[]'::json) FROM (
        SELECT
          gm.user_id as id,
          p.username,
          p.full_name,
          p.display_name,
          p.avatar_url,
          json_build_object(
            'username', p.username,
            'full_name', p.full_name,
            'display_name', p.display_name,
            'avatar_url', p.avatar_url
          ) as profiles
        FROM group_members gm
        JOIN profiles p ON p.id = gm.user_id
        WHERE gm.group_id = p_group_id
        ORDER BY gm.joined_at ASC
      ) m
    ),
    'expenses', (
      SELECT COALESCE(json_agg(row_to_json(e_row)), '[]'::json) FROM (
        SELECT
          e.id, e.name, e.amount, e.created_at, e.paid_by, e.split_type, e.category, -- ← ADDED e.category HERE
          json_build_object(
            'full_name', COALESCE(p.full_name, ''),
            'username', COALESCE(p.username, ''),
            'display_name', COALESCE(p.display_name, ''),
            'avatar_url', COALESCE(p.avatar_url, '')
          ) as profiles,
          (
            SELECT COALESCE(json_agg(json_build_object(
              'user_id', es.user_id,
              'amount', es.amount,
              'id', es.id,
              'profiles', json_build_object(
                'full_name', COALESCE(sp.full_name, ''),
                'display_name', COALESCE(sp.display_name, ''),
                'avatar_url', COALESCE(sp.avatar_url, '')
              )
            )), '[]'::json)
            FROM expense_splits es
            JOIN profiles sp ON sp.id = es.user_id
            WHERE es.expense_id = e.id
          ) as expense_splits
        FROM expenses e
        JOIN profiles p ON p.id = e.paid_by
        WHERE e.group_id = p_group_id
        ORDER BY e.created_at DESC
        LIMIT 50
      ) e_row
    ),
    'balances', (
      SELECT COALESCE(json_agg(row_to_json(b)), '[]'::json)
      FROM get_group_balances(p_group_id) b
    ),
    -- Additive: the same definition, every currency, so the group page and the PDF can render one
    -- block per currency without another migration. 'balances' above keeps its old shape and its old
    -- single-currency meaning.
    'balances_by_currency', (
      SELECT COALESCE(json_agg(
               json_build_object(
                 'user_id', b.user_id,
                 'display_name', b.display_name,
                 'avatar_url', b.avatar_url,
                 'total_paid', b.total_paid,
                 'total_owed', b.total_owed,
                 'net_balance', b.net_balance,
                 'currency', b.currency
               ) ORDER BY b.currency, b.user_id
             ), '[]'::json)
      FROM public.group_balances(p_group_id) b
    ),
    'pending_settlements', (
      SELECT COALESCE(json_agg(row_to_json(s)), '[]'::json) FROM (
        SELECT
          s.id, s.group_id, s.from_user, s.to_user,
          s.amount, s.status, s.notes, s.created_at, s.created_by,
          json_build_object(
            'display_name', COALESCE(fp.display_name, fp.username, ''),
            'username', COALESCE(fp.username, ''),
            'avatar_url', COALESCE(fp.avatar_url, '')
          ) as from_profile,
          json_build_object(
            'display_name', COALESCE(tp.display_name, tp.username, ''),
            'username', COALESCE(tp.username, ''),
            'avatar_url', COALESCE(tp.avatar_url, '')
          ) as to_profile
        FROM settlements s
        JOIN profiles fp ON fp.id = s.from_user
        JOIN profiles tp ON tp.id = s.to_user
        WHERE s.group_id = p_group_id AND s.status = 'pending'
        ORDER BY s.created_at DESC
      ) s
    ),
    'completed_settlements', (
      SELECT COALESCE(json_agg(row_to_json(s)), '[]'::json) FROM (
        SELECT
          s.id, s.group_id, s.from_user, s.to_user,
          s.amount, s.status, s.notes, s.created_at, s.created_by,
          json_build_object(
            'display_name', COALESCE(fp.display_name, fp.username, ''),
            'username', COALESCE(fp.username, ''),
            'avatar_url', COALESCE(fp.avatar_url, '')
          ) as from_profile,
          json_build_object(
            'display_name', COALESCE(tp.display_name, tp.username, ''),
            'username', COALESCE(tp.username, ''),
            'avatar_url', COALESCE(tp.avatar_url, '')
          ) as to_profile
        FROM settlements s
        JOIN profiles fp ON fp.id = s.from_user
        JOIN profiles tp ON tp.id = s.to_user
        WHERE s.group_id = p_group_id AND s.status = 'completed'
        ORDER BY s.created_at DESC
        LIMIT 20
      ) s
    )
  ) INTO v_result;

  RETURN v_result;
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
    'net_balance', COALESCE(b.net_balance, 0),
    -- Additive, so the row shape the app already reads is untouched. A legacy group can hold money in
    -- more than one currency; those buckets cannot be summed into net_balance, so they are reported
    -- beside it and the card can render them with their own symbol (#117).
    'other_currency_balances', COALESCE(oc.balances, '[]'::json)
  ) ORDER BY ug.created_at DESC), '[]'::json)
  INTO v_groups
  FROM user_groups ug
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
$function$;
