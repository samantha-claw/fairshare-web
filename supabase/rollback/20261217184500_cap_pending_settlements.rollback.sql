-- Rollback for 20261217184500_cap_pending_settlements.
--
-- Restores create_settlement exactly as 20261212150000 left it, read back out of the live
-- catalogue before the change rather than retyped: the only difference from the migration is the
-- v_pending declaration and the pending-sum cap. Dropping the cap re-opens #92's gap - a caller can
-- hold any number of pending settlements for one debt, and each one notifies the recipient.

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
$function$

