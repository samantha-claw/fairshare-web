-- Rollback for 20261225030000_activity_settlement_currency (#662).
--
-- Restores the four writers to their CURRENT definitions, exactly as they stand before this migration:
--
--   * `log_settlement_recorded` as `20261210202000` (the baseline) wrote it;
--   * `create_settlement` as `20261217184500_cap_pending_settlements` wrote it;
--   * `respond_to_settlement` as `20261212150000_settlement_currency_in_balance_rpcs` wrote it;
--   * `cancel_settlement` as `20261222090000_cancel_settlement_codes` wrote it.
--
-- The `currency` keys this migration added to existing `activity_log` rows are NOT removed. They are
-- true statements about rows that already happened, and the metadata merge that added them cannot be
-- told apart afterwards from a key a writer had put there. Removing them would delete facts to restore
-- a shape, which is the wrong trade; the schema change itself is what this file reverses.

CREATE OR REPLACE FUNCTION public.log_settlement_recorded()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  INSERT INTO public.activity_log (group_id, user_id, action, metadata)
  VALUES (
    NEW.group_id,
    NEW.created_by,
    'settlement_recorded',
    jsonb_build_object(
      'settlement_id', NEW.id,
      'from_user', NEW.from_user,
      'to_user', NEW.to_user,
      'amount', NEW.amount
    )
  );
  RETURN NEW;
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

CREATE OR REPLACE FUNCTION public.cancel_settlement(_settlement_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', pg_temp
AS $function$
DECLARE
  v_uid        uuid := auth.uid();
  v_settlement RECORD;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF _settlement_id IS NULL THEN
    RAISE EXCEPTION 'settlement id is required' USING ERRCODE = '22004';
  END IF;

  -- By id alone, so the branches below can tell "not yours" from "not there". The row is locked
  -- before any decision is made, as it was when the filter was in the WHERE clause.
  SELECT * INTO v_settlement
  FROM public.settlements
  WHERE id = _settlement_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'There is no settlement to cancel'
      USING ERRCODE = 'P0253',
            DETAIL = format('settlement_id=%s', _settlement_id);
  END IF;

  IF v_settlement.from_user <> v_uid THEN
    RAISE EXCEPTION 'Settlement not yours to cancel'
      USING ERRCODE = '23514',
            DETAIL = format('settlement_id=%s', _settlement_id);
  END IF;

  IF v_settlement.status <> 'pending' THEN
    RAISE EXCEPTION 'That settlement is already %', v_settlement.status
      USING ERRCODE = 'P0253',
            DETAIL = format('settlement_id=%s status=%s', _settlement_id, v_settlement.status);
  END IF;

  DELETE FROM public.settlements WHERE id = _settlement_id;

  INSERT INTO public.activity_log (group_id, user_id, action, metadata)
  VALUES (
    v_settlement.group_id,
    v_uid,
    'settlement_deleted',
    jsonb_build_object(
      'settlement_id', _settlement_id,
      'amount', v_settlement.amount,
      'to_user', v_settlement.to_user,
      'type', 'settlement'
    )
  );
END;
$function$;
