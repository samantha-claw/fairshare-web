-- [DB] #90: soft leave. Leaving a group, and an owner removing a member, stop deleting the
-- group_members row and record when it ended instead.
--
-- Why this is a money change and not a membership tweak: the balance participant set is built from
-- membership rows, so deleting the row made a member's debt disappear from the group while their
-- expenses and splits stayed behind. The remaining members' nets stopped summing to zero and the debt
-- could no longer be settled, because there was no member row left to settle with (#90). Keeping the
-- row with `left_at` set means a departed member stays in the balance and settle list until they are
-- square, which is the design docs/DECISIONS.md already records ("Soft leave").
--
-- What this migration does:
--   1. group_members.left_at, plus is_active_member_of() and was_member_of().
--   2. is_group_member()/is_member_of() keep their names and now mean "active member", so the six call
--      sites in the baseline and both existing policies become correct without being rewritten.
--   3. leave_group() and remove_member_from_group() set left_at instead of deleting.
--   4. A member who rejoins reuses the row they left, so the unique (group_id, user_id) constraint
--      holds and the earlier membership is not lost.
--   5. Every membership check in a policy says which question it is asking: was_member_of for reads a
--      former member needs in order to settle, is_active_member_of for writes.
--   6. The client DELETE policy on group_members is dropped: a browser delete would destroy the row and
--      the debt with it, exactly as it would have with leave_group before #28.
--
-- THE WRITE-PATH SWEEP. "A departed member cannot move money" has to hold on every path that moves
-- money, not on the ones that happened to be swept. The rule per path, after this migration:
--
--   add_expense_custom_split     caller, payer and every split recipient must be active members
--   edit_expense_custom_split    the caller must be an active member (added here; it was missing, so a
--                                member who left could still edit an expense they created)
--   delete_expense               the caller must be an active member (added here; it was missing, so a
--                                departed member could delete the expense they created and take the
--                                debt with it)
--   expenses / expense_splits / settlements, direct writes
--                                no INSERT, UPDATE or DELETE policy exists for a departed member; the
--                                only write policies are expenses_insert_secure (active member, and
--                                caller is payer and creator) and the owner's two on group_members
--   leave_group                  refuses while any currency bucket is non-zero
--   remove_member_from_group     the owner may remove a member who owes; the debt stays visible
--   delete_my_account            refuses while the user appears in any expense or settlement in a group
--                                that has another member, because the cascade from profiles would take
--                                the other members' splits with it (#124 tracks the anonymisation that
--                                would let the account go without the ledger)
--   create_settlement            allowed for a former member, deliberately: a balance recreated by an
--   cancel_settlement            edit to a pre-leave expense has to stay payable. cancel_settlement is
--   respond_to_settlement        sender-only and respond_to_settlement recipient-only, so neither can
--                                be used to move someone else's money.
--
-- READ ACCESS, stated rather than narrowed. Every SELECT policy on group content answers
-- was_member_of, so a former member can still read the group's expenses, splits, settlements and the
-- group row, whatever their balance. Narrowing that to "only while they have a balance" would mean
-- computing a balance per row inside RLS, which is not a cost worth paying on a read path. What
-- removal ends is the ability to write and the membership itself, not the ability to read a ledger
-- their own money is in. The two predicates are not an oracle either: each answers only about the
-- caller, or about another user when the caller owns the group. Two side effects of that choice,
-- recorded so nobody "fixes" them by accident:
--   - create_settlement and respond_to_settlement test membership by asking whether a row exists. That
--     was an active-member test when rows were deleted; it is a was-member test now. That is the answer
--     the money path wants, and it changed by side effect rather than by anyone writing was_member_of.
--   - members_update_owner_roles carries an UPDATE policy for a group owner, and since this migration
--     it would cover left_at too, but `authenticated` holds no UPDATE privilege on group_members: the
--     grant matrix gives it SELECT and INSERT only, so the policy is inert and a direct table UPDATE
--     from the client is impossible. Measured 2026-12-14 on a fresh chain from main and on the Dev
--     copy: has_table_privilege('authenticated','public.group_members','UPDATE') is false, and an
--     authenticated PATCH of a membership row returns 42501 (#250).
--   - an owner can still undo a leave, by RPC rather than by the policy: add_member_to_group is
--     SECURITY DEFINER, owner-only, granted to authenticated, and clears left_at when the owner
--     re-adds a departed friend, while join_group_securely does the same for the caller holding a
--     valid invite token. Nothing in this chain is FORCE ROW LEVEL SECURITY, so the definer body is
--     not stopped by the policy above. Re-adding a member is not a money write, so neither path is
--     changed here; whether a departed member should be re-addable at all is #250's remaining question.
--
-- The zero-balance rule on leaving is unchanged: it is a guard at the moment of leaving, not a
-- permanent invariant. A departed member can still end up with a balance if a pre-leave expense is
-- edited afterwards, and that is deliberate - the balance stays visible and settleable rather than the
-- edit being refused.
--
-- Not in this migration: owner-removal of a member who still owes money is now allowed and keeps the
-- debt visible (option 2 in #90). Refusing the removal was the alternative; this follows the decision
-- record instead of inventing a product rule here. The app's own queries that read group_members
-- without filtering left_at are #122, and no app code is touched.


-- 1. the column ------------------------------------------------------------------------------

ALTER TABLE public.group_members ADD COLUMN left_at timestamp with time zone;

COMMENT ON COLUMN public.group_members.left_at IS
  'When this membership ended. NULL means the member is active. A departed row is kept so expenses, splits and balances that name this member stay resolvable (#15, #90).';

-- 2. predicates ------------------------------------------------------------------------------

-- The two predicates docs/DECISIONS.md names. Both take the user explicitly rather than reading
-- auth.uid(), so a policy on another table can ask about any member, and both are SECURITY DEFINER
-- with a pinned search_path like every other function here (#20).
CREATE OR REPLACE FUNCTION public.is_active_member_of(_group_id uuid, _user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  -- The subject must be the caller, unless the caller owns the group. Every policy passes auth.uid(),
  -- so this costs nothing there; without it the two helpers are a membership oracle any signed-in user
  -- could point at anyone (#123 review).
  SELECT EXISTS (
    SELECT 1
    FROM public.group_members gm
    WHERE gm.group_id = _group_id
      AND gm.user_id = _user_id
      AND gm.left_at IS NULL
  ) AND (
    _user_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.groups g
      WHERE g.id = _group_id AND g.owner_id = auth.uid()
    )
  );
$function$;

CREATE OR REPLACE FUNCTION public.was_member_of(_group_id uuid, _user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  -- Same subject rule as is_active_member_of: yourself, or the group's owner asking about a member.
  SELECT EXISTS (
    SELECT 1
    FROM public.group_members gm
    WHERE gm.group_id = _group_id
      AND gm.user_id = _user_id
  ) AND (
    _user_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.groups g
      WHERE g.id = _group_id AND g.owner_id = auth.uid()
    )
  );
$function$;

REVOKE ALL ON FUNCTION public.is_active_member_of(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.was_member_of(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_member_of(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.was_member_of(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.is_group_member(_group_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT public.is_active_member_of(_group_id, auth.uid());
$function$;

CREATE OR REPLACE FUNCTION public.is_member_of(_group_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT public.is_active_member_of(_group_id, auth.uid());
$function$;

-- 3. leave and removal set left_at -----------------------------------------------------------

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
    WHERE gm.group_id = _group_id AND gm.user_id = v_uid AND gm.left_at IS NULL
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

  -- Soft leave (#15, docs/DECISIONS.md "Soft leave"): the row stays and records when the member left,
  -- so their expenses and splits keep a name and their balances stay visible until they are settled.
  UPDATE public.group_members
  SET left_at = now()
  WHERE group_id = _group_id AND user_id = v_uid AND left_at IS NULL;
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

    -- Soft removal (#90): the membership row stays with left_at set, so a member who still owes money
    -- stays in the group's balances and can still settle. Deleting the row is what made the debt vanish.
    UPDATE public.group_members
    SET left_at = now()
    WHERE group_id = _group_id AND user_id = _user_id AND left_at IS NULL;
END;
$function$;

-- 4. rejoining reuses the row ----------------------------------------------------------------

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

  -- Check not already an active member
  IF EXISTS (
    SELECT 1 FROM group_members
    WHERE group_id = p_group_id AND user_id = auth.uid() AND left_at IS NULL
  ) THEN
    RAISE EXCEPTION 'You are already a member of this group.';
  END IF;

  -- Rejoining reuses the row the member left behind rather than inserting a second one: the unique
  -- (group_id, user_id) constraint stays, and the history of the earlier membership is not lost.
  UPDATE group_members
  SET left_at = NULL, joined_at = now(), role = 'member'
  WHERE group_id = p_group_id AND user_id = auth.uid() AND left_at IS NOT NULL;

  IF NOT FOUND THEN
    INSERT INTO group_members (group_id, user_id, role)
    VALUES (p_group_id, auth.uid(), 'member');
  END IF;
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

    -- ── Guard 6: Target must not already be an active member ──
    IF EXISTS (
        SELECT 1 FROM public.group_members
        WHERE group_id = _group_id
          AND user_id = _user_id
          AND left_at IS NULL
    ) THEN
        RAISE EXCEPTION 'User is already a member of this group.';
    END IF;

    -- ── All checks passed — add the member, reusing a row they left behind ──
    UPDATE public.group_members
    SET left_at = NULL, joined_at = now(), role = 'member'
    WHERE group_id = _group_id AND user_id = _user_id AND left_at IS NOT NULL;

    IF NOT FOUND THEN
        INSERT INTO public.group_members (group_id, user_id, role)
        VALUES (_group_id, _user_id, 'member');
    END IF;
END;
$function$;

-- 5. writes require an active membership -----------------------------------------------------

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

-- 6. reads and lists that must respect left_at ----------------------------------------------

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
       AND gm.left_at IS NULL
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
   WHERE gm.left_at IS NULL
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
        SELECT user_id FROM public.group_members WHERE group_id = _group_id AND left_at IS NULL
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
    v_group_id   UUID;
BEGIN
    -- #10: without this guard a NULL auth.uid() makes the permission check below NULL, and plpgsql
    -- treats NULL as false, so the check is skipped entirely.
    IF v_caller IS NULL THEN
        RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
    END IF;

    -- جلب معلومات المصروف والمجموعة
    SELECT e.created_by, g.owner_id, e.group_id INTO v_created_by, v_owner_id, v_group_id
    FROM public.expenses e
    JOIN public.groups g ON e.group_id = g.id
    WHERE e.id = _expense_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'المصروف غير موجود.' USING ERRCODE = 'P0002';
    END IF;

    -- #90 review: deleting an expense is a money write, so it needs the same active-membership test
    -- the other write paths have. Without it a member who left could delete the expense they created
    -- and erase the debt with it, which is the finding this PR exists to close, reached another way.
    IF NOT EXISTS (
        SELECT 1 FROM public.group_members
        WHERE group_id = v_group_id AND user_id = v_caller AND left_at IS NULL
    ) THEN
        RAISE EXCEPTION 'You are no longer a member of this group' USING ERRCODE = '42501';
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
  v_has_shared_money BOOLEAN;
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

  -- #90 review: deleting the account cascades from profiles, and every money row points at profiles:
  -- expenses.paid_by/created_by, expense_splits.user_id, settlements.from/to/created_by and
  -- group_members.user_id are all ON DELETE CASCADE. On a shared ledger that deletes the expenses this
  -- user paid together with the other members' splits inside them, deletes the splits they owed, and
  -- leaves expenses whose splits no longer sum - the residual group_balances reports and
  -- simplify_group_debts refuses. A pending settlement is only one instance of that, so the guard is
  -- the whole money history in any group that has another member.
  SELECT EXISTS (
    SELECT 1
    FROM public.expenses e
    WHERE (
        e.paid_by = v_user_id
        OR e.created_by = v_user_id
        OR EXISTS (
          SELECT 1 FROM public.expense_splits es
          WHERE es.expense_id = e.id AND es.user_id = v_user_id
        )
      )
      AND EXISTS (
        SELECT 1 FROM public.group_members gm
        WHERE gm.group_id = e.group_id AND gm.user_id <> v_user_id
      )
  ) OR EXISTS (
    SELECT 1
    FROM public.settlements s
    WHERE (s.from_user = v_user_id OR s.to_user = v_user_id OR s.created_by = v_user_id)
      AND EXISTS (
        SELECT 1 FROM public.group_members gm
        WHERE gm.group_id = s.group_id AND gm.user_id <> v_user_id
      )
  ) INTO v_has_shared_money;

  IF v_has_shared_money THEN
    RAISE EXCEPTION 'CANNOT_DELETE_HAS_SHARED_MONEY' USING ERRCODE = '23514';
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

-- 7. policies --------------------------------------------------------------------------------

-- Every membership check in a policy now says which of the two questions it is asking. Reads that a
-- former member needs in order to see and settle a balance use was_member_of; writes use
-- is_active_member_of, so a member who has left cannot add or edit an expense.
DROP POLICY IF EXISTS activity_log_select_members ON public.activity_log;
CREATE POLICY activity_log_select_members ON public.activity_log
  FOR SELECT TO authenticated
  USING (public.was_member_of(group_id, auth.uid()));

DROP POLICY IF EXISTS "Members can view expenses" ON public.expenses;
CREATE POLICY "Members can view expenses" ON public.expenses
  FOR SELECT TO authenticated
  USING (public.was_member_of(group_id, auth.uid()) OR public.is_owner_of(group_id));

DROP POLICY IF EXISTS expenses_select_members ON public.expenses;
CREATE POLICY expenses_select_members ON public.expenses
  FOR SELECT TO authenticated
  USING (public.was_member_of(group_id, auth.uid()));

DROP POLICY IF EXISTS expenses_insert_secure ON public.expenses;
CREATE POLICY expenses_insert_secure ON public.expenses
  FOR INSERT TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND paid_by = auth.uid()
    AND public.is_active_member_of(group_id, auth.uid())
  );

DROP POLICY IF EXISTS "Members can view splits" ON public.expense_splits;
CREATE POLICY "Members can view splits" ON public.expense_splits
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.expenses
    WHERE expenses.id = expense_splits.expense_id
      AND (public.was_member_of(expenses.group_id, auth.uid()) OR public.is_owner_of(expenses.group_id))
  ));

DROP POLICY IF EXISTS splits_select_members ON public.expense_splits;
CREATE POLICY splits_select_members ON public.expense_splits
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.expenses e
    WHERE e.id = expense_splits.expense_id
      AND public.was_member_of(e.group_id, auth.uid())
  ));

DROP POLICY IF EXISTS settlements_select_members ON public.settlements;
CREATE POLICY settlements_select_members ON public.settlements
  FOR SELECT TO authenticated
  USING (public.was_member_of(group_id, auth.uid()));

-- A former member keeps the group row so the app can open the group and settle what they owe.
DROP POLICY IF EXISTS groups_select ON public.groups;
CREATE POLICY groups_select ON public.groups
  FOR SELECT TO authenticated
  USING (owner_id = auth.uid() OR public.was_member_of(id, auth.uid()));

-- The client-side DELETE policy on group_members goes, for the same reason #28 dropped the leave one:
-- a direct delete from the browser would destroy the membership row and with it the balance a departed
-- member still owes. Removal has to go through remove_member_from_group, which now sets left_at.
DROP POLICY IF EXISTS members_delete_owner ON public.group_members;
