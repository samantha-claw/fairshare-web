-- [DB] rollback for 20261212160000_switch_balance_readers.sql
--
-- Restores the two previous definitions verbatim, so `get_group_balances` and `get_dashboard_data`
-- compute their own balances again. That is the state `main` was in before this change, and it is safe
-- to run before or after the rollback of 20261212140000: the restored bodies reference neither the new
-- definition nor the currency column.

CREATE OR REPLACE FUNCTION public.get_group_balances(_group_id uuid)
 RETURNS TABLE(user_id uuid, display_name text, avatar_url text, total_paid numeric, total_owed numeric, net_balance numeric)
 LANGUAGE sql
 STABLE
AS $function$
  WITH member_ids AS (
    SELECT gm.user_id
    FROM group_members gm
    WHERE gm.group_id = _group_id
  ),
  paid AS (
    SELECT e.paid_by AS uid, COALESCE(SUM(e.amount), 0) AS total
    FROM expenses e
    WHERE e.group_id = _group_id
    GROUP BY e.paid_by
  ),
  owed AS (
    SELECT es.user_id AS uid, COALESCE(SUM(es.amount), 0) AS total
    FROM expense_splits es
    JOIN expenses e ON e.id = es.expense_id
    WHERE e.group_id = _group_id
    GROUP BY es.user_id
  ),
  settled_out AS (
    -- Money I sent out (completed only)
    SELECT s.from_user AS uid, COALESCE(SUM(s.amount), 0) AS total
    FROM settlements s
    WHERE s.group_id = _group_id AND s.status = 'completed'
    GROUP BY s.from_user
  ),
  settled_in AS (
    -- Money I received (completed only)
    SELECT s.to_user AS uid, COALESCE(SUM(s.amount), 0) AS total
    FROM settlements s
    WHERE s.group_id = _group_id AND s.status = 'completed'
    GROUP BY s.to_user
  )
  SELECT
    m.user_id,
    COALESCE(p.display_name, p.username, 'User') AS display_name,
    p.avatar_url,
    COALESCE(pd.total, 0) AS total_paid,
    COALESCE(ow.total, 0) AS total_owed,
    (COALESCE(pd.total, 0) - COALESCE(ow.total, 0)
     + COALESCE(so.total, 0) - COALESCE(si.total, 0)
    ) AS net_balance
  FROM member_ids m
  JOIN profiles p ON p.id = m.user_id
  LEFT JOIN paid pd ON pd.uid = m.user_id
  LEFT JOIN owed ow ON ow.uid = m.user_id
  LEFT JOIN settled_out so ON so.uid = m.user_id
  LEFT JOIN settled_in si ON si.uid = m.user_id;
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

  -- Groups with balances (single query with CTEs)
  WITH user_groups AS (
    SELECT g.id, g.name, g.currency, g.owner_id, g.created_at
    FROM group_members gm
    JOIN groups g ON g.id = gm.group_id
    WHERE gm.user_id = v_uid
  ),
  expense_paid AS (
    SELECT e.group_id, COALESCE(SUM(e.amount), 0) as total
    FROM expenses e
    WHERE e.group_id IN (SELECT id FROM user_groups)
      AND e.paid_by = v_uid
    GROUP BY e.group_id
  ),
  expense_owed AS (
    SELECT e.group_id, COALESCE(SUM(es.amount), 0) as total
    FROM expense_splits es
    JOIN expenses e ON e.id = es.expense_id
    WHERE e.group_id IN (SELECT id FROM user_groups)
      AND es.user_id = v_uid
    GROUP BY e.group_id
  ),
  settle_sent AS (
    SELECT s.group_id, COALESCE(SUM(s.amount), 0) as total
    FROM settlements s
    WHERE s.group_id IN (SELECT id FROM user_groups)
      AND s.from_user = v_uid AND s.status = 'completed'
    GROUP BY s.group_id
  ),
  settle_received AS (
    SELECT s.group_id, COALESCE(SUM(s.amount), 0) as total
    FROM settlements s
    WHERE s.group_id IN (SELECT id FROM user_groups)
      AND s.to_user = v_uid AND s.status = 'completed'
    GROUP BY s.group_id
  )
  SELECT COALESCE(json_agg(json_build_object(
    'group_id', ug.id,
    'group_name', ug.name,
    'currency', ug.currency,
    'owner_id', ug.owner_id,
    'created_at', ug.created_at,
    'net_balance', (
      COALESCE(ep.total, 0) + COALESCE(ss.total, 0)
      - COALESCE(eo.total, 0) - COALESCE(sr.total, 0)
    )
  ) ORDER BY ug.created_at DESC), '[]'::json)
  INTO v_groups
  FROM user_groups ug
  LEFT JOIN expense_paid ep ON ep.group_id = ug.id
  LEFT JOIN expense_owed eo ON eo.group_id = ug.id
  LEFT JOIN settle_sent ss ON ss.group_id = ug.id
  LEFT JOIN settle_received sr ON sr.group_id = ug.id;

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
