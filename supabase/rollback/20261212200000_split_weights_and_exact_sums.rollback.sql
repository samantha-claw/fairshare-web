-- [API] rollback for 20261212200000_split_weights_and_exact_sums.sql
--
-- Restores both write-path function bodies and get_group_details to the definitions this migration
-- replaced, verbatim, and drops the shares column and the weight guard.
--
-- Order matters: the functions are restored before the column is dropped, because the migration's
-- versions name `shares` and would fail to be replaced once the column is gone - and any call in
-- between would error rather than silently store a weight nobody can read.
--
-- Run this only after the app stops sending `shares` and `percentage` in the split payload, or the
-- restored functions will reject the payload's extra keys with a cast error rather than ignore
-- them. That is the same shape as the forward migration: the app and the schema move together.

BEGIN;

CREATE OR REPLACE FUNCTION public.add_expense_custom_split(_group_id uuid, _name text, _amount numeric, _splits jsonb, _split_type text, _paid_by uuid, _category text DEFAULT 'other'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$DECLARE
  v_expense_id UUID;
  v_current_user UUID;
  v_paid_by_is_member BOOLEAN;
  v_caller_is_member BOOLEAN;
  v_split_total NUMERIC;
BEGIN
  v_current_user := auth.uid();

  IF v_current_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- ✅ FIX 1: Verify the CALLER is a group member
  SELECT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = _group_id AND user_id = v_current_user AND left_at IS NULL
) INTO v_caller_is_member;

  IF NOT v_caller_is_member THEN
    RAISE EXCEPTION 'You are not a member of this group';
  END IF;

  -- ✅ FIX 2: Verify _paid_by is ALSO a group member
  SELECT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = _group_id AND user_id = _paid_by AND left_at IS NULL
) INTO v_paid_by_is_member;

  IF NOT v_paid_by_is_member THEN
    RAISE EXCEPTION 'The payer must be a member of this group';
  END IF;

  -- ✅ FIX 3: Validate amount is positive
  IF _amount <= 0 THEN
    RAISE EXCEPTION 'Expense amount must be positive';
  END IF;

  -- ✅ FIX 4: Validate splits sum to total amount (within rounding tolerance)
  SELECT COALESCE(SUM((value->>'amount')::NUMERIC), 0)
  FROM jsonb_array_elements(_splits)
  INTO v_split_total;

  IF ABS(v_split_total - _amount) > 0.02 THEN
    RAISE EXCEPTION 'Split amounts must sum to the total expense amount. Got % expected %',
      v_split_total, _amount;
  END IF;

  -- ✅ FIX 5: Validate all split user_ids are group members
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(_splits) s
    WHERE NOT EXISTS (
      SELECT 1 FROM public.group_members gm
      WHERE gm.group_id = _group_id
        AND gm.user_id = (s.value->>'user_id')::UUID
        AND gm.left_at IS NULL
)
) THEN
    RAISE EXCEPTION 'All split recipients must be group members';
  END IF;

  INSERT INTO public.expenses (group_id, paid_by, created_by, name, amount, split_type, category)
  VALUES (_group_id, _paid_by, v_current_user, _name, _amount, _split_type::public.split_type, _category::public.expense_category)
RETURNING id INTO v_expense_id;

  INSERT INTO public.expense_splits (expense_id, user_id, amount)
  SELECT v_expense_id,
         (value->>'user_id')::UUID,
         (value->>'amount')::NUMERIC
  FROM jsonb_array_elements(_splits);

  RETURN v_expense_id;
END;$function$;

CREATE OR REPLACE FUNCTION public.edit_expense_custom_split(_expense_id uuid, _name text, _amount numeric, _paid_by uuid, _splits jsonb, _split_type text, _category text DEFAULT 'other'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_current_user UUID;
  v_group_id UUID;
  v_created_by UUID;
  v_paid_by_is_member BOOLEAN;
  v_split_total NUMERIC;
BEGIN
  v_current_user := auth.uid();

  IF v_current_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Get expense info and verify it exists
  SELECT e.created_by, e.group_id
  INTO v_created_by, v_group_id
  FROM public.expenses e
  WHERE e.id = _expense_id;

  IF v_group_id IS NULL THEN
    RAISE EXCEPTION 'Expense not found';
  END IF;

  -- The caller must still be an active member (#90 review): a departed member could otherwise keep
  -- editing an expense they created and move everyone else's balances from outside the group.
  IF NOT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = v_group_id AND user_id = v_current_user AND left_at IS NULL
  ) THEN
    RAISE EXCEPTION 'You are no longer a member of this group' USING ERRCODE = '42501';
  END IF;

  -- Only the creator or the group owner can edit
  IF v_current_user != v_created_by AND NOT EXISTS (
    SELECT 1 FROM public.groups
    WHERE id = v_group_id AND owner_id = v_current_user
  ) THEN
    RAISE EXCEPTION 'You do not have permission to edit this expense';
  END IF;

  -- Verify _paid_by is a group member
  SELECT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = v_group_id AND user_id = _paid_by AND left_at IS NULL
) INTO v_paid_by_is_member;

  IF NOT v_paid_by_is_member THEN
    RAISE EXCEPTION 'The payer must be a member of this group';
  END IF;

  -- Validate amount is positive
  IF _amount <= 0 THEN
    RAISE EXCEPTION 'Expense amount must be positive';
  END IF;

  -- Validate splits sum to total
  SELECT COALESCE(SUM((value->>'amount')::NUMERIC), 0)
  FROM jsonb_array_elements(_splits)
  INTO v_split_total;

  IF ABS(v_split_total - _amount) > 0.02 THEN
    RAISE EXCEPTION 'Split amounts must sum to the total expense amount. Got % expected %',
    v_split_total, _amount;
  END IF;

  -- Validate all split user_ids are group members
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(_splits) s
    WHERE NOT EXISTS (
      SELECT 1 FROM public.group_members gm
      WHERE gm.group_id = v_group_id
      AND gm.user_id = (s.value->>'user_id')::UUID
      AND gm.left_at IS NULL
    )
  ) THEN
    RAISE EXCEPTION 'All split recipients must be group members';
  END IF;

  -- All checks passed — apply the update
  UPDATE public.expenses
  SET
    name = _name,
    amount = _amount,
    paid_by = _paid_by,
    split_type = _split_type::public.split_type,
    category = _category::public.expense_category,
    updated_at = now()
  WHERE id = _expense_id;

  DELETE FROM public.expense_splits WHERE expense_id = _expense_id;

  INSERT INTO public.expense_splits (expense_id, user_id, amount)
  SELECT
    _expense_id,
    (value->>'user_id')::UUID,
    (value->>'amount')::NUMERIC
  FROM jsonb_array_elements(_splits);

END;
$function$;

CREATE OR REPLACE FUNCTION public.edit_expense_custom_split(_expense_id uuid, _name text, _amount numeric, _paid_by uuid, _splits jsonb, _split_type text, _category text DEFAULT 'other'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_current_user UUID;
  v_group_id UUID;
  v_created_by UUID;
  v_paid_by_is_member BOOLEAN;
  v_split_total NUMERIC;
BEGIN
  v_current_user := auth.uid();

  IF v_current_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Get expense info and verify it exists
  SELECT e.created_by, e.group_id
  INTO v_created_by, v_group_id
  FROM public.expenses e
  WHERE e.id = _expense_id;

  IF v_group_id IS NULL THEN
    RAISE EXCEPTION 'Expense not found';
  END IF;

  -- The caller must still be an active member (#90 review): a departed member could otherwise keep
  -- editing an expense they created and move everyone else's balances from outside the group.
  IF NOT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = v_group_id AND user_id = v_current_user AND left_at IS NULL
  ) THEN
    RAISE EXCEPTION 'You are no longer a member of this group' USING ERRCODE = '42501';
  END IF;

  -- Only the creator or the group owner can edit
  IF v_current_user != v_created_by AND NOT EXISTS (
    SELECT 1 FROM public.groups
    WHERE id = v_group_id AND owner_id = v_current_user
  ) THEN
    RAISE EXCEPTION 'You do not have permission to edit this expense';
  END IF;

  -- Verify _paid_by is a group member
  SELECT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = v_group_id AND user_id = _paid_by AND left_at IS NULL
) INTO v_paid_by_is_member;

  IF NOT v_paid_by_is_member THEN
    RAISE EXCEPTION 'The payer must be a member of this group';
  END IF;

  -- Validate amount is positive
  IF _amount <= 0 THEN
    RAISE EXCEPTION 'Expense amount must be positive';
  END IF;

  -- Validate splits sum to total
  SELECT COALESCE(SUM((value->>'amount')::NUMERIC), 0)
  FROM jsonb_array_elements(_splits)
  INTO v_split_total;

  IF ABS(v_split_total - _amount) > 0.02 THEN
    RAISE EXCEPTION 'Split amounts must sum to the total expense amount. Got % expected %',
    v_split_total, _amount;
  END IF;

  -- Validate all split user_ids are group members
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(_splits) s
    WHERE NOT EXISTS (
      SELECT 1 FROM public.group_members gm
      WHERE gm.group_id = v_group_id
      AND gm.user_id = (s.value->>'user_id')::UUID
      AND gm.left_at IS NULL
    )
  ) THEN
    RAISE EXCEPTION 'All split recipients must be group members';
  END IF;

  -- All checks passed — apply the update
  UPDATE public.expenses
  SET
    name = _name,
    amount = _amount,
    paid_by = _paid_by,
    split_type = _split_type::public.split_type,
    category = _category::public.expense_category,
    updated_at = now()
  WHERE id = _expense_id;

  DELETE FROM public.expense_splits WHERE expense_id = _expense_id;

  INSERT INTO public.expense_splits (expense_id, user_id, amount)
  SELECT
    _expense_id,
    (value->>'user_id')::UUID,
    (value->>'amount')::NUMERIC
  FROM jsonb_array_elements(_splits);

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

DROP TRIGGER IF EXISTS trg_assert_split_weight_matches_type ON public.expense_splits;
DROP FUNCTION IF EXISTS public.assert_split_weight_matches_type();

ALTER TABLE public.expense_splits
  DROP CONSTRAINT IF EXISTS expense_splits_shares_non_negative;

ALTER TABLE public.expense_splits
  DROP COLUMN IF EXISTS shares;

COMMIT;
