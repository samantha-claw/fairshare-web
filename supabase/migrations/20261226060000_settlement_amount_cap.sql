-- [DB] The settlement ceiling: 10,000,000, at the column and in the RPC, by the owner's ruling.
--
-- WHAT WAS WRONG. `create_settlement` refuses an amount above the caller's own debt and nothing else,
-- so with a debt large enough there was no upper bound on a single settlement at all. The client half
-- of this change is #730; this migration is the half that holds when the RPC is called directly, which
-- is the same split #707 already made for expenses.
--
-- THE NUMBER IS THE OWNER'S, BOTH ENDS. He ruled client and server both 10,000,000, with the expense
-- cap left at 1,000,000, and named high-nominal currencies as the reason: a group whose currency makes
-- a debt of eight figures ordinary must still be able to record the settlement that clears it, while a
-- single row above ten million is refused. One number for every currency, in major units, matching how
-- `expenses_amount_cap` states its own bound. It is a constant, not a judgement of a particular group.
--
-- THE COST OF ADDING IT, MEASURED. The constraint validates, so it scans `settlements` once: on Dev at
-- the moment of writing that is **41 rows**, the largest amount **4000.0000** and the smallest
-- **15.0000**, so nothing existing is anywhere near the bound and no row is refused.
--
-- WHERE THE RPC CHECK SITS, AND WHY. After the debt check and before the pending one. The debt bound is
-- tighter and better aimed for ordinary amounts, so it answers first: a caller over-reaching is told
-- they cannot settle more than they owe, which is the sentence they can act on. The constant only binds
-- where the debt itself exceeds 10,000,000, which a high-nominal currency reaches while the expense cap
-- stays at 1,000,000 - and there it is the backstop, with its own sentence, in the same shape as the
-- expense message ("Settlement amount cannot be more than 10,000,000" against "Expense amount cannot be
-- more than 1,000,000"). Before the pending check because a request that the ceiling refuses anyway
-- should not first be told how much room its pending rows leave.
--
-- WHY THE RAISE CARRIES NO ERRCODE, AND WHAT THE USER ACTUALLY SEES. The ceiling is unreachable
-- through the app by design: `lib/validations.ts` caps a settlement at 10,000,000 in `settlementSchema`,
-- and `hooks/group/use-group-settlements.ts:90-97` validates against that schema and returns before
-- `supabase.rpc("create_settlement", ...)` is called. So the sentence the app shows for an amount above
-- the ceiling is the client's own, and this raise is never reached from the client. It is reached by a
-- direct RPC call - which is the whole reason the constraint and this check exist - and there the
-- sentence is the one below. Because that caller is not the app's user, the raise needs no ERRCODE for
-- the client to map: the client's switch would fall through to its generic failure sentence, and that is
-- the correct outcome for a path the client cannot take.
--
-- WHICH MESSAGE A USER SEES WHEN BOTH APPLY. Both applying means the amount is above the debt and above
-- the ceiling, so the debt message wins: "The amount is more than you owe in this group: N CUR". The
-- ceiling sentence is reachable only in the case it exists for - debt above 10,000,000 and an amount
-- between the ceiling and the debt.
--
-- BASELINE, RESOLVED AT THE MOMENT OF WRITING. The newest definition of `create_settlement` in the
-- chain is `20261226050000_expense_amount_cap.sql:296`, which is this PR's own earlier migration - not
-- `20261226020000_group_archive.sql`, which the expense-cap migration replaced. The body below is that
-- definition with one block added and nothing else changed: the ceiling check between the debt check
-- and the pending check. The rollback restores that body byte-identical.
--
-- ROLLBACK drops `settlements_amount_cap` and restores the 20261226050000 body. What that does to the
-- app: a single settlement above 10,000,000 is accepted again as long as the caller's debt covers it,
-- which is the state this migration was written to close.

ALTER TABLE public.settlements
  ADD CONSTRAINT settlements_amount_cap CHECK (amount <= 10000000);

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

  -- The decimals rule is the currency's own exponent, which is what `settlements_amount_scale` enforces
  -- on the stored row (`amount = trunc(amount, currency_exponent(currency))`). Two decimals was the
  -- USD rule applied to every currency: it refused a legal three-decimal BHD or KWD settlement before
  -- the row was built, while the column and the CHECK would have accepted it. The check sits here, not
  -- with the floor, because the currency is only known after the lookup directly above.
  IF _amount <> round(_amount, public.currency_exponent(v_currency)) THEN
    RAISE EXCEPTION 'The amount cannot have more than % decimals in %',
      public.currency_exponent(v_currency), v_currency USING ERRCODE = '22023';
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

  -- The ceiling, after the debt check and before the pending one. The debt bound is tighter and better
  -- aimed for normal amounts, so it answers first: a caller who is over-reaching is told they cannot
  -- settle more than they owe, which is the sentence that lets them fix it. This constant only binds
  -- where the debt itself exceeds 10,000,000 - reachable in a high-nominal currency while the expense
  -- cap stays at 1,000,000 - and there it is the backstop with its own sentence.
  IF _amount > 10000000 THEN
    RAISE EXCEPTION 'Settlement amount cannot be more than 10,000,000';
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
