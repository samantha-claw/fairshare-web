-- [DB] #12: the balance RPCs took a caller-supplied user id and skipped auth.
--
-- Two things, per the audit and the decision recorded in docs/DECISIONS.md ("Removals: ...
-- get_user_dashboard_balances, get_user_total_balance (dead, zero call sites - #12 drops them rather
-- than hardening them)").
--
-- 1. The two dead functions are dropped. Neither reads auth.uid(): both take _user_id and sum that
--    user's money. get_user_total_balance returns another user's total to any caller, including
--    anonymous, who holds the id. get_user_dashboard_balances has the same shape and today fails on
--    an ambiguous "group_id" reference, so it leaks nothing yet, but the missing check is the same
--    and fixing the ambiguity alone would turn it into a live disclosure. They have zero call sites
--    in the app, so they are removed instead of rewritten.
--
-- 2. The two balance RPCs the app actually calls already derive the subject from auth.uid(), but
--    neither refused a caller without one and neither pinned its search_path. Both are recreated
--    with an explicit NULL-caller guard and SET search_path TO 'public', pg_temp.
--
--    pg_temp has to be named and has to come last. Without the SET clause the temporary schema is
--    searched FIRST for relations, and a SET clause naming only public does not change that: a
--    caller-created temporary table named expenses, groups or settlements is still found before
--    public.expenses inside the function, which runs as its owner. Naming pg_temp last is the form
--    PostgreSQL's own guidance for SECURITY DEFINER functions prescribes, and it is the form the
--    schema-wide follow-up on #18 should standardise on.
--
--    Nothing else in either body changed: they were extracted from the baseline and only the SET
--    clause and the guard were added.
--
-- Grants are untouched. #13 (4943b8d) already revoked PUBLIC/anon EXECUTE on both live functions and
-- granted them to authenticated, and CREATE OR REPLACE keeps the ACL; the guard below asserts that.

-- 1. The dead functions ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.get_user_dashboard_balances(uuid);
DROP FUNCTION IF EXISTS public.get_user_total_balance(uuid);

-- 2. get_dashboard_data(): the live dashboard balance RPC ------------------------------------------
CREATE OR REPLACE FUNCTION public.get_dashboard_data()
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', pg_temp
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

-- 3. get_group_details(): the live per-group balance RPC -------------------------------------------
CREATE OR REPLACE FUNCTION public.get_group_details(p_group_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', pg_temp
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

-- Guard: runs on every apply, so the CI Migrations job and any later apply fail instead of quietly
-- bringing back a caller-supplied subject or an unpinned search_path.
DO $$
DECLARE
  v_dash oid := 'public.get_dashboard_data()'::regprocedure;
  v_grp  oid := 'public.get_group_details(uuid)'::regprocedure;
BEGIN
  IF to_regprocedure('public.get_user_total_balance(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'get_user_total_balance still exists: #12 is open again';
  END IF;

  IF to_regprocedure('public.get_user_dashboard_balances(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'get_user_dashboard_balances still exists: #12 is open again';
  END IF;

  IF position('Not authenticated' in pg_get_functiondef(v_dash)) = 0 THEN
    RAISE EXCEPTION 'get_dashboard_data has no NULL-caller guard';
  END IF;

  IF position('Not authenticated' in pg_get_functiondef(v_grp)) = 0 THEN
    RAISE EXCEPTION 'get_group_details has no NULL-caller guard';
  END IF;

  -- The exact string, so a later migration that rewrites the pin as 'public' alone - the form that
  -- still lets pg_temp shadow public - fails here instead of shipping.
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = v_dash AND 'search_path=public, pg_temp' = ANY(proconfig)) THEN
    RAISE EXCEPTION 'get_dashboard_data lost its pinned search_path (expected: public, pg_temp)';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = v_grp AND 'search_path=public, pg_temp' = ANY(proconfig)) THEN
    RAISE EXCEPTION 'get_group_details lost its pinned search_path (expected: public, pg_temp)';
  END IF;

  IF NOT has_function_privilege('authenticated', v_dash, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_grp, 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated lost EXECUTE on a live balance RPC';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     AND (has_function_privilege('anon', v_dash, 'EXECUTE')
          OR has_function_privilege('anon', v_grp, 'EXECUTE')) THEN
    RAISE EXCEPTION 'anon can execute a live balance RPC';
  END IF;
END
$$;
