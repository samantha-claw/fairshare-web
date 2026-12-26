-- [DB] Rollback: the single-expense ceiling comes out and the three functions go back to
-- `20261226020000_group_archive.sql` verbatim, which is the newest definition of each before this
-- migration. Nothing else is touched: the constraint is the only object this migration added, and
-- dropping it leaves no row behind because it never rewrote one.
--
-- What rolling back does to the app: the cap returns to being the form's alone (`lib/validations.ts:250`)
-- so a direct RPC call can write a row above it, and a three-decimal BHD or KWD settlement is refused
-- again by the two-decimal rule.

ALTER TABLE public.expenses DROP CONSTRAINT IF EXISTS expenses_amount_cap;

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
  PERFORM public.assert_group_active(_group_id);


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

  PERFORM public.assert_group_active(v_group_id);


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

CREATE OR REPLACE FUNCTION public.create_settlement(_group_id uuid, _to_user uuid, _amount numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid      uuid := auth.uid();
  v_currency text;
  v_net      numeric;
  v_pending  numeric;
  v_id       uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF _group_id IS NULL OR _to_user IS NULL OR _amount IS NULL THEN
    RAISE EXCEPTION 'group, recipient and amount are all required' USING ERRCODE = '22004';
  END IF;
  PERFORM public.assert_group_active(_group_id);


  IF _to_user = v_uid THEN
    RAISE EXCEPTION 'You cannot record a settlement to yourself' USING ERRCODE = '22023';
  END IF;

  IF _amount <= 0 THEN
    RAISE EXCEPTION 'The amount must be greater than zero' USING ERRCODE = '22023';
  END IF;

  IF _amount <> round(_amount, 2) THEN
    RAISE EXCEPTION 'The amount cannot have more than two decimals' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = _group_id AND gm.user_id = v_uid
  ) THEN
    RAISE EXCEPTION 'You are not a member of this group' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = _group_id AND gm.user_id = _to_user
  ) THEN
    RAISE EXCEPTION 'The recipient is not a member of this group' USING ERRCODE = '22023';
  END IF;

  SELECT gr.currency INTO v_currency FROM public.groups gr WHERE gr.id = _group_id;

  IF v_currency IS NULL THEN
    RAISE EXCEPTION 'Group not found' USING ERRCODE = '22023';
  END IF;

  -- Net debt for the caller in the group's currency, recomputed from the ledger.
  WITH paid AS (
    SELECT COALESCE(SUM(e.amount), 0) AS total
    FROM public.expenses e
    WHERE e.group_id = _group_id AND e.paid_by = v_uid AND e.currency = v_currency
  ),
  owed AS (
    SELECT COALESCE(SUM(es.amount), 0) AS total
    FROM public.expense_splits es
    JOIN public.expenses e ON e.id = es.expense_id
    WHERE e.group_id = _group_id AND es.user_id = v_uid AND e.currency = v_currency
  ),
  sent AS (
    SELECT COALESCE(SUM(s.amount), 0) AS total
    FROM public.settlements s
    WHERE s.group_id = _group_id AND s.from_user = v_uid AND s.status = 'completed'
      AND s.currency = v_currency
  ),
  received AS (
    SELECT COALESCE(SUM(s.amount), 0) AS total
    FROM public.settlements s
    WHERE s.group_id = _group_id AND s.to_user = v_uid AND s.status = 'completed'
      AND s.currency = v_currency
  )
  SELECT (SELECT total FROM paid) - (SELECT total FROM owed)
         + (SELECT total FROM sent) - (SELECT total FROM received)
    INTO v_net;

  -- A caller who owes nothing has nothing to settle. This is a precondition they cannot satisfy by
  -- retrying, so it is 22023 rather than the 23514 the app maps to "your balance changed, refresh".
  IF v_net >= 0 THEN
    RAISE EXCEPTION 'You do not owe money in this group, so there is nothing to settle'
      USING ERRCODE = '22023';
  END IF;

  IF _amount > -v_net THEN
    RAISE EXCEPTION 'The amount is more than you owe in this group: % %', round(-v_net, 2), v_currency
      USING ERRCODE = '23514';
  END IF;

  -- #92: pending requests count against the same debt. Without this a caller can create any number of
  -- pending settlements for one debt - the per-request check above passes every time - and each one
  -- notifies the recipient. Approval already refuses the second one, so the ledger was never at risk;
  -- what this stops is the notification spam and the pile of meaningless rows.
  --
  -- The cap is the group-wide pending total rather than a per-recipient one, because `v_net` is the
  -- caller's group-wide net: capping per recipient would let a caller exceed their debt by spreading
  -- the same requests across people. Instalments stay legitimate as long as they fit inside the debt.
  SELECT COALESCE(SUM(s.amount), 0) INTO v_pending
  FROM public.settlements s
  WHERE s.group_id = _group_id
    AND s.from_user = v_uid
    AND s.status = 'pending'
    AND s.currency = v_currency;

  IF v_pending + _amount > -v_net THEN
    RAISE EXCEPTION 'You already have % % pending in this group, so you can request at most % more',
      round(v_pending, 2), v_currency, round(GREATEST(-v_net - v_pending, 0), 2)
      USING ERRCODE = 'P0092',
            DETAIL = format('pending=%s room=%s currency=%s',
                            round(v_pending, 2),
                            round(GREATEST(-v_net - v_pending, 0), 2),
                            v_currency);
  END IF;

  -- Everything the client used to choose is decided here: sender, creator, status, notes.
  INSERT INTO public.settlements (group_id, from_user, to_user, amount, currency, notes, status, created_by)
  VALUES (_group_id, v_uid, _to_user, _amount, v_currency, 'Settle up', 'pending', v_uid)
  RETURNING id INTO v_id;

  -- The log row the client used to insert. settlement_recorded is written by the insert trigger; this
  -- one says the request was initiated by the sender.
  INSERT INTO public.activity_log (group_id, user_id, action, metadata)
  VALUES (
    _group_id,
    v_uid,
    'settlement_initiated',
    jsonb_build_object('settlement_id', v_id, 'amount', _amount, 'to_user', _to_user, 'type', 'settlement',
                        'currency', v_currency)
  );

  RETURN v_id;
END;
$function$;
