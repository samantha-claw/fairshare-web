-- [API] Stage 2B Step 5 / #35: exact splits, and the share weight stored on the split row.
--
-- Two changes that have to land together.
--
-- 1. THE 0.02 TOLERANCE GOES. add_expense_custom_split and edit_expense_custom_split both accepted a
--    split total within 0.02 of the amount, which is how a percentage split that rounds each share
--    independently (3.33 + 3.33 + 3.33 against 10.00) got stored with a cent missing. #35 is that
--    cent. From here the sum must equal the amount exactly, and percentages, when the payload
--    carries them, must total exactly 100.00 - the 0.5-point allowance the app applied goes too.
--    Nothing about the allocator lives here: the server action computes the splits with lib/money.ts
--    and this function only refuses to store anything that does not add up.
--
-- 2. THE WEIGHT IS STORED. expense_splits had a percentage column that nothing wrote and no share
--    column at all, while get_group_details returned only user_id, amount, id and profiles. That is
--    #125: the edit form seeded a weight that never came back, fell back to an even split, and
--    rewrote the money when someone saved an untouched expense. A 1:2 split cannot be recovered
--    from 3.34 and 6.66, so the weight has to be stored rather than derived.
--
-- Both functions keep their signatures, their guards and their error codes, so the app's call shape
-- does not change. Fractional shares are not supported: `shares` is an integer because the
-- allocator's weight is an integer, and a fractional share is a percentage in disguise.
--
-- Rollback: supabase/rollback/20261212200000_split_weights_and_exact_sums.rollback.sql restores both
-- function bodies and the previous get_group_details verbatim and drops the column.

ALTER TABLE public.expense_splits
  ADD COLUMN IF NOT EXISTS shares integer;

ALTER TABLE public.expense_splits
  DROP CONSTRAINT IF EXISTS expense_splits_shares_non_negative;

ALTER TABLE public.expense_splits
  ADD CONSTRAINT expense_splits_shares_non_negative
  CHECK (shares IS NULL OR shares >= 0);

-- A weight on a row whose expense is not a shares split would be silently ignored by every reader,
-- so it is rejected rather than stored and forgotten.
CREATE OR REPLACE FUNCTION public.assert_split_weight_matches_type()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_split_type public.split_type;
BEGIN
  SELECT e.split_type INTO v_split_type FROM public.expenses e WHERE e.id = NEW.expense_id;

  IF NEW.shares IS NOT NULL AND v_split_type IS DISTINCT FROM 'shares'::public.split_type THEN
    RAISE EXCEPTION 'A split can only carry shares when the expense split type is shares, this one is %', v_split_type
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.percentage IS NOT NULL AND v_split_type IS DISTINCT FROM 'percentage'::public.split_type THEN
    RAISE EXCEPTION 'A split can only carry a percentage when the expense split type is percentage, this one is %', v_split_type
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.assert_split_weight_matches_type() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.assert_split_weight_matches_type() FROM anon;
REVOKE ALL ON FUNCTION public.assert_split_weight_matches_type() FROM authenticated;

DROP TRIGGER IF EXISTS trg_assert_split_weight_matches_type ON public.expense_splits;
CREATE TRIGGER trg_assert_split_weight_matches_type
  BEFORE INSERT OR UPDATE ON public.expense_splits
  FOR EACH ROW EXECUTE FUNCTION public.assert_split_weight_matches_type();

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

  -- #35: exact, with no tolerance. The allocator hands whole minor units that sum to the amount,
  -- so a gap here is a real cent going missing rather than arithmetic noise.
  SELECT COALESCE(SUM((value->>'amount')::NUMERIC), 0)
  FROM jsonb_array_elements(_splits)
  INTO v_split_total;

  IF v_split_total <> _amount THEN
    RAISE EXCEPTION 'Split amounts must sum to the total expense amount. Got % expected %',
      v_split_total, _amount;
  END IF;


  -- RFC #1: percentages, when carried, must total exactly 100.00. The 0.5-point allowance the app
  -- used to apply is gone with the amount tolerance.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(_splits) s WHERE s.value ? 'percentage'
  ) THEN
    IF (SELECT COALESCE(SUM((value->>'percentage')::NUMERIC), 0)
        FROM jsonb_array_elements(_splits)) <> 100 THEN
      RAISE EXCEPTION 'Split percentages must total exactly 100, got %',
        (SELECT COALESCE(SUM((value->>'percentage')::NUMERIC), 0)
         FROM jsonb_array_elements(_splits));
    END IF;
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

  INSERT INTO public.expense_splits (expense_id, user_id, amount, percentage, shares)
  SELECT v_expense_id,
         (value->>'user_id')::UUID,
         (value->>'amount')::NUMERIC,
         (value->>'percentage')::NUMERIC,
         (value->>'shares')::INTEGER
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

  -- #35: exact, with no tolerance. See add_expense_custom_split.
  SELECT COALESCE(SUM((value->>'amount')::NUMERIC), 0)
  FROM jsonb_array_elements(_splits)
  INTO v_split_total;

  IF v_split_total <> _amount THEN
    RAISE EXCEPTION 'Split amounts must sum to the total expense amount. Got % expected %',
    v_split_total, _amount;
  END IF;


  -- RFC #1: percentages, when carried, must total exactly 100.00. The 0.5-point allowance the app
  -- used to apply is gone with the amount tolerance.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(_splits) s WHERE s.value ? 'percentage'
  ) THEN
    IF (SELECT COALESCE(SUM((value->>'percentage')::NUMERIC), 0)
        FROM jsonb_array_elements(_splits)) <> 100 THEN
      RAISE EXCEPTION 'Split percentages must total exactly 100, got %',
        (SELECT COALESCE(SUM((value->>'percentage')::NUMERIC), 0)
         FROM jsonb_array_elements(_splits));
    END IF;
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

  INSERT INTO public.expense_splits (expense_id, user_id, amount, percentage, shares)
  SELECT
    _expense_id,
    (value->>'user_id')::UUID,
    (value->>'amount')::NUMERIC,
    (value->>'percentage')::NUMERIC,
    (value->>'shares')::INTEGER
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
