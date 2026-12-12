-- [DB] #58 (RFC #2) Step 3, part 1b: the three settlement-aware RPCs join the currency buckets.
--
-- WHY THIS IS PART OF THE SAME CHANGE
--
-- `group_balances` places a completed settlement in the bucket of `settlements.currency`. Three RPCs
-- still summed every completed settlement with no currency filter and then applied the total to the
-- group's current currency: `leave_group` (the zero-balance guard), `create_settlement` (how much the
-- caller owes) and `respond_to_settlement` (whether the debt behind a pending settlement still
-- exists). On a group that changed currency after a settlement was stamped, those three and the
-- definition would disagree about whether a member owes anything - one would let them leave and the
-- other would keep showing a balance, or a settlement would be refused against a debt the balance
-- view does not have. Part 2 only switches readers, so nothing later in the plan would have picked
-- this up.
--
-- WHAT CHANGES, FUNCTION BY FUNCTION
--
--   leave_group             settlements are grouped by their own currency and every such currency
--                           becomes a bucket, so the guard checks exactly what the definition shows.
--   create_settlement       sent and received are filtered to the group currency bucket the amount
--                           is denominated in, and the insert states the currency explicitly rather
--                           than leaning on the stamping trigger.
--   respond_to_settlement   the bucket is the settlement's own currency, not the group's current one,
--                           so approving an old settlement cannot reinterpret it.
--
-- No signature, error code or message changes, so the app is unaffected. The rollback restores the
-- three previous definitions verbatim.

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
  v_id       uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF _group_id IS NULL OR _to_user IS NULL OR _amount IS NULL THEN
    RAISE EXCEPTION 'group, recipient and amount are all required' USING ERRCODE = '22004';
  END IF;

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
    jsonb_build_object('settlement_id', v_id, 'amount', _amount, 'to_user', _to_user, 'type', 'settlement')
  );

  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.respond_to_settlement(p_settlement_id uuid, p_action text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid        uuid := auth.uid();
  v_settlement RECORD;
  v_currency   text;
  v_net        numeric;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF p_settlement_id IS NULL OR p_action IS NULL THEN
    RAISE EXCEPTION 'settlement id and action are both required' USING ERRCODE = '22004';
  END IF;

  IF p_action NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'Invalid action. Must be "approve" or "reject".' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_settlement
  FROM public.settlements
  WHERE id = p_settlement_id AND to_user = v_uid AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Settlement not found, already processed, or you are not the recipient'
      USING ERRCODE = '23514';
  END IF;

  IF p_action = 'approve' THEN
    -- The bucket is the settlement's own currency, not the group's current one: a group that changed
    -- currency since the settlement was stamped must not have that settlement reinterpreted.
    v_currency := v_settlement.currency;

    WITH paid AS (
      SELECT COALESCE(SUM(e.amount), 0) AS total
      FROM public.expenses e
      WHERE e.group_id = v_settlement.group_id AND e.paid_by = v_settlement.from_user
        AND e.currency = v_currency
    ),
    owed AS (
      SELECT COALESCE(SUM(es.amount), 0) AS total
      FROM public.expense_splits es
      JOIN public.expenses e ON e.id = es.expense_id
      WHERE e.group_id = v_settlement.group_id AND es.user_id = v_settlement.from_user
        AND e.currency = v_currency
    ),
    sent AS (
      SELECT COALESCE(SUM(s.amount), 0) AS total
      FROM public.settlements s
      WHERE s.group_id = v_settlement.group_id AND s.from_user = v_settlement.from_user
        AND s.status = 'completed' AND s.id <> v_settlement.id
        AND s.currency = v_currency
    ),
    received AS (
      SELECT COALESCE(SUM(s.amount), 0) AS total
      FROM public.settlements s
      WHERE s.group_id = v_settlement.group_id AND s.to_user = v_settlement.from_user
        AND s.status = 'completed'
        AND s.currency = v_currency
    )
    SELECT (SELECT total FROM paid) - (SELECT total FROM owed)
           + (SELECT total FROM sent) - (SELECT total FROM received)
      INTO v_net;

    IF v_net >= 0 OR v_settlement.amount > -v_net THEN
      RAISE EXCEPTION 'The debt behind this settlement changed: % % is no longer owed',
        round(CASE WHEN v_net < 0 THEN -v_net ELSE 0 END, 2), v_currency
        USING ERRCODE = '23514';
    END IF;

    UPDATE public.settlements
    SET status = 'completed', settled_at = NOW()
    WHERE id = p_settlement_id;

    INSERT INTO public.activity_log (group_id, user_id, action, metadata)
    VALUES (
      v_settlement.group_id,
      v_uid,
      'settlement_approved',
      jsonb_build_object(
        'settlement_id', p_settlement_id,
        'amount', v_settlement.amount,
        'from_user', v_settlement.from_user
      )
    );
  ELSE
    UPDATE public.settlements
    SET status = 'rejected'
    WHERE id = p_settlement_id;

    INSERT INTO public.activity_log (group_id, user_id, action, metadata)
    VALUES (
      v_settlement.group_id,
      v_uid,
      'settlement_rejected',
      jsonb_build_object(
        'settlement_id', p_settlement_id,
        'amount', v_settlement.amount,
        'from_user', v_settlement.from_user
      )
    );
  END IF;
END;
$function$;
