-- [DB] Rollback for 20261226020000_group_archive.sql.
--
-- Restores the exact pre-migration definitions of the four replaced functions (captured with
-- pg_get_functiondef from a fresh chain at `519f610`), drops the objects the migration added, and
-- removes the two columns.
--
-- WHAT IT CANNOT UNDO: nothing. The migration writes no row, so the rollback has no data to restore -
-- except the archive timestamps themselves, which leave with the columns. If an archive happened in
-- production before this runs, that state is gone: `archived_at` disappears and every archived group
-- becomes an ordinary group again, writable. That is the intended meaning of a rollback here and it
-- should be a deliberate act, not a routine one.
--
-- Order matters: the triggers first (they call assert_group_active), then the functions, then the
-- columns. `group_archived` stays in the enum - PostgreSQL cannot remove a value from an enum type,
-- and an unused value is harmless; see the companion rollback note.

DROP TRIGGER IF EXISTS trg_expenses_group_archived ON public.expenses;
DROP TRIGGER IF EXISTS trg_settlements_group_archived ON public.settlements;

DROP FUNCTION IF EXISTS public.guard_archived_group_write();
DROP FUNCTION IF EXISTS public.my_archived_groups();
DROP FUNCTION IF EXISTS public.archive_group(uuid);
DROP FUNCTION IF EXISTS public.assert_group_active(uuid);

-- The four replaced definitions, restored verbatim.
CREATE OR REPLACE FUNCTION public.guard_group_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_expenses    bigint;
  v_settlements bigint;
BEGIN
  SELECT count(*) INTO v_expenses    FROM public.expenses    WHERE group_id = OLD.id;
  SELECT count(*) INTO v_settlements FROM public.settlements WHERE group_id = OLD.id;

  IF v_expenses > 0 OR v_settlements > 0 THEN
    RAISE EXCEPTION 'This group still holds money and cannot be deleted'
      USING ERRCODE = 'P0252',
            DETAIL  = format('expenses=%s settlements=%s', v_expenses, v_settlements),
            HINT    = 'Transfer ownership to another member and leave the group instead. A group can be deleted once it has no expenses and no settlements.';
  END IF;

  RETURN OLD;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.my_group_balances()
 RETURNS TABLE(group_id uuid, user_id uuid, display_name text, avatar_url text, total_paid numeric, total_owed numeric, net_balance numeric, currency text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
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

CREATE OR REPLACE FUNCTION public.get_group_details(p_group_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_result JSON;
  v_is_owner BOOLEAN;
  v_invite JSON;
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

  -- #34: the invite metadata is owner-only. A member who is not the owner gets null and is expected to
  -- say the link is managed by the owner, rather than render an empty token.
  SELECT (owner_id = v_uid) INTO v_is_owner FROM public.groups WHERE id = p_group_id;
  IF v_is_owner IS TRUE THEN
    SELECT json_build_object(
             'active', count(*) > 0,
             'expires_at', max(expires_at)
           )
      INTO v_invite
    FROM public.group_invites
    WHERE group_id = p_group_id
      AND revoked_at IS NULL
      AND expires_at > now();
  END IF;

  SELECT json_build_object(
    'group', (
      SELECT row_to_json(g) FROM (
        SELECT id, name, description, owner_id, currency, created_at
        FROM public.groups WHERE id = p_group_id
      ) g
    ),
    -- #34: the token itself never leaves the RPCs. The owner gets whether a live invite exists and
    -- when it dies; everyone else gets null. A plaintext token comes only from reset_group_invite_token.
    'invite', v_invite,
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
        WHERE gm.group_id = p_group_id AND gm.left_at IS NULL
        ORDER BY gm.joined_at ASC
      ) m
    ),
    -- Additive: `members` stays the active member list the app already renders, and former members
    -- arrive beside it so a departed member who still has a balance is visible rather than dropped.
    'former_members', (
      SELECT COALESCE(json_agg(row_to_json(fm) ORDER BY fm.left_at ASC), '[]'::json) FROM (
        SELECT
          gm.user_id as id,
          p.username,
          p.full_name,
          p.display_name,
          p.avatar_url,
          gm.left_at
        FROM group_members gm
        JOIN profiles p ON p.id = gm.user_id
        WHERE gm.group_id = p_group_id AND gm.left_at IS NOT NULL
      ) fm
    ),
    'expenses', (
      SELECT COALESCE(json_agg(row_to_json(e_row)), '[]'::json) FROM (
        SELECT
          e.id, e.name, e.amount, e.created_at, e.paid_by, e.split_type, e.category, -- ← ADDED e.category HERE
          e.currency, -- #619: the row's own currency, so the export and the analysis read it per row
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
              'percentage', es.percentage,
              'shares', es.shares,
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

ALTER TABLE public.groups
  DROP CONSTRAINT IF EXISTS groups_archived_at_after_created,
  DROP COLUMN IF EXISTS archived_by,
  DROP COLUMN IF EXISTS archived_at;
