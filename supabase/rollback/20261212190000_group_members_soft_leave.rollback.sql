-- Rollback for 20261212190000_group_members_soft_leave.sql.
--
-- DESTRUCTIVE: dropping left_at has to put back what the hard delete used to do, so every departed
-- membership row is deleted first. Run it only on a database where those rows carry no money.


DROP POLICY IF EXISTS activity_log_select_members ON public.activity_log;
CREATE POLICY activity_log_select_members ON public.activity_log
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = activity_log.group_id AND gm.user_id = auth.uid()
  ));

DROP POLICY IF EXISTS "Members can view expenses" ON public.expenses;
CREATE POLICY "Members can view expenses" ON public.expenses
  FOR SELECT TO authenticated
  USING (public.is_member_of(group_id) OR public.is_owner_of(group_id));

DROP POLICY IF EXISTS expenses_select_members ON public.expenses;
CREATE POLICY expenses_select_members ON public.expenses
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = expenses.group_id AND gm.user_id = auth.uid()
  ));

DROP POLICY IF EXISTS expenses_insert_secure ON public.expenses;
CREATE POLICY expenses_insert_secure ON public.expenses
  FOR INSERT TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND paid_by = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.group_members gm
      WHERE gm.group_id = expenses.group_id AND gm.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Members can view splits" ON public.expense_splits;
CREATE POLICY "Members can view splits" ON public.expense_splits
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.expenses
    WHERE expenses.id = expense_splits.expense_id
      AND (public.is_member_of(expenses.group_id) OR public.is_owner_of(expenses.group_id))
  ));

DROP POLICY IF EXISTS splits_select_members ON public.expense_splits;
CREATE POLICY splits_select_members ON public.expense_splits
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
    FROM public.expenses e
    JOIN public.group_members gm ON gm.group_id = e.group_id
    WHERE e.id = expense_splits.expense_id AND gm.user_id = auth.uid()
  ));

DROP POLICY IF EXISTS settlements_select_members ON public.settlements;
CREATE POLICY settlements_select_members ON public.settlements
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = settlements.group_id AND gm.user_id = auth.uid()
  ));

DROP POLICY IF EXISTS groups_select ON public.groups;
CREATE POLICY groups_select ON public.groups
  FOR SELECT TO authenticated
  USING (owner_id = auth.uid() OR public.is_member_of(id));

DROP POLICY IF EXISTS members_delete_owner ON public.group_members;
CREATE POLICY members_delete_owner ON public.group_members
  FOR DELETE TO authenticated
  USING (public.is_owner_of(group_id) AND user_id <> auth.uid());

CREATE OR REPLACE FUNCTION public.is_group_member(_group_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM group_members
    WHERE group_id = _group_id
    AND user_id = auth.uid()
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_member_of(_group_id uuid)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_members.group_id = _group_id
    AND group_members.user_id = auth.uid()
  );
$function$;

CREATE OR REPLACE FUNCTION public.leave_group(_group_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid      uuid := auth.uid();
  v_owner    uuid;
  v_currency text;
  v_net      numeric;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF _group_id IS NULL THEN
    RAISE EXCEPTION 'group id is required' USING ERRCODE = '22004';
  END IF;

  -- Not a member: the desired end state already holds, so this is a no-op rather than an error. Same
  -- decision as #87's remove_member_from_group.
  IF NOT EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = _group_id AND gm.user_id = v_uid
  ) THEN
    RETURN;
  END IF;

  SELECT g.owner_id INTO v_owner FROM public.groups g WHERE g.id = _group_id;

  IF v_owner = v_uid THEN
    RAISE EXCEPTION 'The group owner cannot leave the group' USING ERRCODE = '42501';
  END IF;

  -- Money rule: any non-zero bucket in any currency refuses the leave, and the message names the
  -- currency so the app can say which one.
  SELECT bucket.currency, bucket.net
    INTO v_currency, v_net
  FROM (
    WITH g AS (
      SELECT gr.currency FROM public.groups gr WHERE gr.id = _group_id
    ),
    paid AS (
      SELECT e.currency AS cur, SUM(e.amount) AS total
      FROM public.expenses e
      WHERE e.group_id = _group_id AND e.paid_by = v_uid
      GROUP BY e.currency
    ),
    owed AS (
      SELECT e.currency AS cur, SUM(es.amount) AS total
      FROM public.expense_splits es
      JOIN public.expenses e ON e.id = es.expense_id
      WHERE e.group_id = _group_id AND es.user_id = v_uid
      GROUP BY e.currency
    ),
    sent AS (
      -- Bucketed by the settlement's own currency. Crediting every settlement to the group's current
      -- currency, as this did before, disagrees with group_balances on any group that changed
      -- currency after a settlement was stamped.
      SELECT s.currency AS cur, SUM(s.amount) AS total
      FROM public.settlements s
      WHERE s.group_id = _group_id AND s.from_user = v_uid AND s.status = 'completed'
      GROUP BY s.currency
    ),
    received AS (
      SELECT s.currency AS cur, SUM(s.amount) AS total
      FROM public.settlements s
      WHERE s.group_id = _group_id AND s.to_user = v_uid AND s.status = 'completed'
      GROUP BY s.currency
    ),
    curs AS (
      SELECT currency AS cur FROM g
      UNION
      SELECT cur FROM paid
      UNION
      SELECT cur FROM owed
      UNION
      SELECT cur FROM sent
      UNION
      SELECT cur FROM received
    )
    SELECT c.cur AS currency,
           COALESCE(p.total, 0) - COALESCE(o.total, 0)
           + COALESCE(se.total, 0) - COALESCE(re.total, 0)
           AS net
    FROM curs c
    LEFT JOIN paid p ON p.cur = c.cur
    LEFT JOIN owed o ON o.cur = c.cur
    LEFT JOIN sent se ON se.cur = c.cur
    LEFT JOIN received re ON re.cur = c.cur
  ) bucket
  WHERE bucket.net <> 0
  LIMIT 1;

  IF v_net IS NOT NULL THEN
    RAISE EXCEPTION 'Your balance in this group is not settled: % %', round(v_net, 2), v_currency
      USING ERRCODE = '23514';
  END IF;

  -- Hard delete for now. #15's soft leave (group_members.left_at) replaces this statement; the rest of
  -- the function does not change when it does.
  DELETE FROM public.group_members
  WHERE group_id = _group_id AND user_id = v_uid;
END;
$function$;

CREATE OR REPLACE FUNCTION public.remove_member_from_group(_group_id uuid, _user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_caller   UUID := auth.uid();
    v_is_owner BOOLEAN;
    v_is_self  BOOLEAN;
BEGIN
    -- #11: without this, a NULL auth.uid() turns the check below into NULL, which plpgsql treats as
    -- false, so the check is skipped and the DELETE still runs.
    IF v_caller IS NULL THEN
        RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
    END IF;

    -- A NULL argument falls through the same way: no row matches, nothing is deleted, and the caller
    -- is told it worked.
    IF _group_id IS NULL OR _user_id IS NULL THEN
        RAISE EXCEPTION 'Invalid member or group id' USING ERRCODE = '22004';
    END IF;

    -- Both of these are non-null now, so `v_is_owner OR v_is_self` cannot evaluate to NULL.
    v_is_owner := EXISTS (
        SELECT 1 FROM public.groups WHERE id = _group_id AND owner_id = v_caller
    );
    v_is_self := (_user_id = v_caller);

    -- التأكد من أن الشخص الذي يحذف هو المالك، أو أن العضو يغادر بنفسه
    IF NOT (v_is_owner OR v_is_self) THEN
        RAISE EXCEPTION 'ليس لديك صلاحية لحذف هذا العضو.' USING ERRCODE = '42501';
    END IF;

    -- منع المالك من حذف نفسه (يجب أن ينقل الملكية أو يحذف المجموعة بالكامل)
    IF EXISTS (SELECT 1 FROM public.groups WHERE id = _group_id AND owner_id = _user_id) THEN
        RAISE EXCEPTION 'لا يمكن لمالك المجموعة المغادرة. قم بحذف المجموعة بدلاً من ذلك.' USING ERRCODE = '42501';
    END IF;

    -- تنفيذ الحذف
    DELETE FROM public.group_members WHERE group_id = _group_id AND user_id = _user_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.join_group_securely(p_group_id uuid, p_token uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- Validate token
  IF NOT EXISTS (
    SELECT 1 FROM groups
    WHERE id = p_group_id AND invite_token = p_token
  ) THEN
    RAISE EXCEPTION 'Invalid or expired invite link.';
  END IF;

  -- Check not already a member
  IF EXISTS (
    SELECT 1 FROM group_members
    WHERE group_id = p_group_id AND user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'You are already a member of this group.';
  END IF;

  -- Insert membership
  INSERT INTO group_members (group_id, user_id, role)
  VALUES (p_group_id, auth.uid(), 'member');
END;
$function$;

CREATE OR REPLACE FUNCTION public.add_member_to_group(_group_id uuid, _user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_caller_id UUID := auth.uid();
BEGIN
    -- ── Guard 1: Caller must be authenticated ──
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    -- ── Guard 2: Cannot add yourself ──
    IF _user_id = v_caller_id THEN
        RAISE EXCEPTION 'You cannot add yourself to the group.';
    END IF;

    -- ── Guard 3: Only the group OWNER can add members ──
    IF NOT EXISTS (
        SELECT 1 FROM public.groups
        WHERE id = _group_id
          AND owner_id = v_caller_id
    ) THEN
        RAISE EXCEPTION 'Only the group owner can add members.';
    END IF;

    -- ── Guard 4: Target user must exist ──
    IF NOT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = _user_id
    ) THEN
        RAISE EXCEPTION 'User not found.';
    END IF;

    -- ── Guard 5: Target user must be a FRIEND of the caller ──
    IF NOT EXISTS (
        SELECT 1 FROM public.friendships
        WHERE status = 'accepted'
          AND (
            (requester_id = v_caller_id AND receiver_id = _user_id)
            OR
            (receiver_id = v_caller_id AND requester_id = _user_id)
          )
    ) THEN
        RAISE EXCEPTION 'You can only add your friends to the group.';
    END IF;

    -- ── Guard 6: Target must not already be a member ──
    IF EXISTS (
        SELECT 1 FROM public.group_members
        WHERE group_id = _group_id
          AND user_id = _user_id
    ) THEN
        RAISE EXCEPTION 'User is already a member of this group.';
    END IF;

    -- ── All checks passed — add the member ──
    INSERT INTO public.group_members (group_id, user_id, role)
    VALUES (_group_id, _user_id, 'member');
END;
$function$;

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
    WHERE group_id = _group_id AND user_id = v_current_user
) INTO v_caller_is_member;

  IF NOT v_caller_is_member THEN
    RAISE EXCEPTION 'You are not a member of this group';
  END IF;

  -- ✅ FIX 2: Verify _paid_by is ALSO a group member
  SELECT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = _group_id AND user_id = _paid_by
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
    WHERE group_id = v_group_id AND user_id = _paid_by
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

CREATE OR REPLACE FUNCTION public.profile_ids_sharing_group_with_me()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH mine AS (
    SELECT gm.group_id
      FROM public.group_members gm
     WHERE gm.user_id = auth.uid()
    UNION
    SELECT e.group_id
      FROM public.expenses e
     WHERE e.paid_by = auth.uid()
    UNION
    SELECT e.group_id
      FROM public.expense_splits s
      JOIN public.expenses e ON e.id = s.expense_id
     WHERE s.user_id = auth.uid()
  )
  -- Each branch joins `mine` before it fans out, so the planner can drive it from the index on the
  -- group column of each table instead of reading the whole table and filtering afterwards.
  SELECT gm.user_id
    FROM public.group_members gm
    JOIN mine m ON m.group_id = gm.group_id
  UNION
  SELECT e.paid_by
    FROM public.expenses e
    JOIN mine m ON m.group_id = e.group_id
  UNION
  SELECT s.user_id
    FROM public.expense_splits s
    JOIN public.expenses e ON e.id = s.expense_id
    JOIN mine m ON m.group_id = e.group_id;
$function$;

CREATE OR REPLACE FUNCTION public.get_friends_to_invite(_group_id uuid)
 RETURNS TABLE(friend_id uuid, friend_username text, friend_display_name text, friend_avatar_url text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
    RETURN QUERY
    SELECT
        f.friend_id,
        f.friend_username,
        f.friend_display_name,
        f.friend_avatar_url
    FROM get_my_friends() f -- نستخدم الدالة التي أصلحناها تواً
    WHERE f.friend_id NOT IN (
        -- استبعاد الأعضاء الموجودين فعلياً في المجموعة
        SELECT user_id FROM public.group_members WHERE group_id = _group_id
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.delete_expense(_expense_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_caller     UUID := auth.uid();
    v_created_by UUID;
    v_owner_id   UUID;
BEGIN
    -- #10: without this guard a NULL auth.uid() makes the permission check below NULL, and plpgsql
    -- treats NULL as false, so the check is skipped entirely.
    IF v_caller IS NULL THEN
        RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
    END IF;

    -- جلب معلومات المصروف والمجموعة
    SELECT e.created_by, g.owner_id INTO v_created_by, v_owner_id
    FROM public.expenses e
    JOIN public.groups g ON e.group_id = g.id
    WHERE e.id = _expense_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'المصروف غير موجود.' USING ERRCODE = 'P0002';
    END IF;

    -- التحقق من الصلاحيات
    -- IS DISTINCT FROM keeps this NULL-safe: a NULL created_by or owner_id must deny, not pass.
    IF v_caller IS DISTINCT FROM v_created_by AND v_caller IS DISTINCT FROM v_owner_id THEN
        RAISE EXCEPTION 'ليس لديك صلاحية لحذف هذا المصروف.' USING ERRCODE = '42501';
    END IF;

    -- حذف التقسيمات أولاً ثم حذف المصروف
    DELETE FROM public.expense_splits WHERE expense_id = _expense_id;
    DELETE FROM public.expenses WHERE id = _expense_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.delete_my_account()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_id UUID := auth.uid();
  v_debt_amount NUMERIC;
  v_owns_groups BOOLEAN;
BEGIN
  -- 1. التأكد من تسجيل الدخول
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- 2. التأكد إن المستخدم مش مالك لأي مجموعة (owner)
  SELECT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE user_id = v_user_id AND role = 'owner'
) INTO v_owns_groups;

  IF v_owns_groups THEN
    RAISE EXCEPTION 'CANNOT_DELETE_OWNS_GROUPS';
  END IF;

  -- 3. حساب الديون اللي على المستخدم من جدول settlements (استخدمنا from_user)
  SELECT COALESCE(SUM(amount), 0) INTO v_debt_amount
  FROM public.settlements
  WHERE from_user = v_user_id AND status = 'pending';

  IF v_debt_amount > 0 THEN
    RAISE EXCEPTION 'CANNOT_DELETE_HAS_DEBT';
  END IF;

  -- 4. إخفاء بيانات المستخدم من جدول profiles
  UPDATE public.profiles
  SET
    username = 'deleted_user_' || LEFT(v_user_id::TEXT, 8),
    full_name = '[Deleted User]',
    display_name= '[Deleted User]',
    avatar_url = NULL,
    bio = '',
    is_public = false,
    updated_at = now()
  WHERE id = v_user_id;

  -- 5. إزالته من كل المجموعات (كعضو عادي)
  DELETE FROM public.group_members WHERE user_id = v_user_id AND role != 'owner';

  -- 6. مسح الصداقات والإشعارات الخاصة بيه
  DELETE FROM public.friendships WHERE requester_id = v_user_id OR receiver_id = v_user_id;
  DELETE FROM public.notifications WHERE user_id = v_user_id;

  -- 7. أخيراً، حذف حسابه الأساسي من نظام الدخول
  DELETE FROM auth.users WHERE id = v_user_id;
END;
$function$;

DROP FUNCTION IF EXISTS public.is_active_member_of(uuid, uuid);
DROP FUNCTION IF EXISTS public.was_member_of(uuid, uuid);

DELETE FROM public.group_members WHERE left_at IS NOT NULL;

ALTER TABLE public.group_members DROP COLUMN left_at;
