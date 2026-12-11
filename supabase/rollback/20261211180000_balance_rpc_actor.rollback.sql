-- [DB] rollback for 20261211180000_balance_rpc_actor.sql
--
-- Puts the four functions back exactly as the baseline shipped them: the two live balance RPCs lose
-- the NULL-caller guard and the pinned search_path, and the two dead functions exist again, taking a
-- caller-supplied user id and summing that user's money with no auth check. While this is applied,
-- #12 is open again: get_user_total_balance returns any user's total to anyone who can execute it.
-- Do not run it against a database where anon or authenticated can still reach those functions.

-- The dead functions, restored verbatim.
CREATE OR REPLACE FUNCTION public.get_user_dashboard_balances(_user_id uuid)
 RETURNS TABLE(group_id uuid, group_name text, currency text, created_at timestamp with time zone, owner_id uuid, net_balance numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
    RETURN QUERY
    SELECT
        g.id AS group_id,
        g.name AS group_name,
        g.currency,
        g.created_at,
        g.owner_id,
        (
            -- ما دفعته في المجموعة
            COALESCE((SELECT SUM(amount) FROM public.expenses WHERE paid_by = _user_id AND group_id = g.id), 0)
            -
            -- نصيبك من المصاريف
            COALESCE((
                SELECT SUM(es.amount)
                FROM public.expense_splits es
                JOIN public.expenses e ON es.expense_id = e.id
                WHERE es.user_id = _user_id AND e.group_id = g.id
            ), 0)
        ) AS net_balance
    FROM public.groups g
    -- 👈 التعديل السحري هنا: لو أنت المالك (owner) أو عضو (member)، هتظهرلك!
    WHERE g.owner_id = _user_id
       OR EXISTS (SELECT 1 FROM public.group_members gm WHERE gm.group_id = g.id AND gm.user_id = _user_id)
    ORDER BY g.created_at DESC;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_user_total_balance(_user_id uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  total_expense_paid numeric;
    total_expense_owed numeric;
      total_settled_paid numeric;
        total_settled_received numeric;
        BEGIN
          SELECT COALESCE(SUM(amount), 0)
            INTO total_expense_paid
              FROM public.expenses WHERE paid_by = _user_id;

                SELECT COALESCE(SUM(amount), 0)
                  INTO total_expense_owed
                    FROM public.expense_splits WHERE user_id = _user_id;

                      -- Only count COMPLETED settlements, not pending or rejected
                        SELECT COALESCE(SUM(amount), 0)
                          INTO total_settled_paid
                            FROM public.settlements
                              WHERE from_user = _user_id AND status = 'completed';

                                SELECT COALESCE(SUM(amount), 0)
                                  INTO total_settled_received
                                    FROM public.settlements
                                      WHERE to_user = _user_id AND status = 'completed';

                                        RETURN (total_expense_paid + total_settled_paid)
                                               - (total_expense_owed + total_settled_received);
                                               END;
                                               $function$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.profiles (id, username, full_name, display_name)
  VALUES (
    new.id,
    -- بناخد الـ username من الميتا داتا، ولو مش موجود بناخد أول جزء من الإيميل
    COALESCE(new.raw_user_meta_data->>'username', split_part(new.email, '@', 1)),
    COALESCE(new.raw_user_meta_data->>'full_name', ''),
    COALESCE(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1))
  );
  RETURN new;
END;
$function$;

-- The live functions, restored without the guard and the pinned search_path.
CREATE OR REPLACE FUNCTION public.get_dashboard_data()
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_profile JSON;
  v_groups JSON;
  v_recent JSON;
BEGIN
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

CREATE OR REPLACE FUNCTION public.get_group_details(p_group_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_result JSON;
BEGIN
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
