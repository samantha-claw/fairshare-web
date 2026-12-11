-- [API] #28: the two money rules that were browser-only are now enforced on the server.
--
-- Before this migration:
--   hooks/group/use-group-settings.ts    deleted a group_members row directly, after a client-side
--                                        zero-balance check that anyone could skip;
--   hooks/group/use-group-settlements.ts inserted a settlements row with a client-chosen from_user,
--                                        amount and status, and wrote its activity_log row directly.
-- Both could be replayed against PostgREST with any amount, so a member could leave owing money and
-- anyone could record a settlement that never happened. Every other mutation in the app already goes
-- through an RPC; these two were the only exceptions.
--
-- This migration closes that with three new SECURITY DEFINER functions and one tightened one. All
-- four take no user parameter: the subject is auth.uid() and nothing else (#12's lesson).
--
--   leave_group(_group_id)                            membership, then a per-currency zero balance
--   create_settlement(_group_id, _to_user, _amount)   server-chosen sender and status, amount bounded
--                                                    by the caller's net debt
--   cancel_settlement(_settlement_id)                 sender-only, pending-only, writes the log row
--   respond_to_settlement(p_settlement_id, p_action)  NULL guard, search_path pin, and the amount
--                                                    re-checked against the debt at approval time
--
-- Error codes, because the app maps them to localized messages rather than showing SQL text:
--   42501  not authenticated, not yours to do, or the owner trying to leave
--   22004  a required argument is NULL
--   22023  input the caller cannot make valid: zero, negative, more than two decimals, self, a
--          non-member target, or a caller who owes nothing in this group
--   23514  a money rule refused: balance not settled, amount above the debt, nothing to cancel
--
-- THE MONEY RULE, and why it is computed here rather than read from public.balances:
--
-- RFC #2 recorded that `balances` disagrees with the ledger on 21 of 29 positions, so nothing that
-- guards money may read it. Net is recomputed from the ledger: paid + sent - owed - received, over
-- expenses, expense_splits and completed settlements, **per currency**, because a group's currency
-- can be changed after expenses exist (validate_expense_currency forces the group's currency at insert
-- time, but old rows keep theirs).
--
-- One honest limit: settlements have no currency column yet. RFC #2 adds settlements.currency; until
-- that lands a completed settlement is counted in the group's current currency, which is the only
-- currency it can be in when the group has one. When the column exists, the two settlement CTEs below
-- switch to it and this paragraph goes away. A single-currency group, which is every group the app can
-- create today, is unaffected either way.
--
-- One addition beyond the spec on #28, and it is load-bearing rather than cosmetic: the client DELETE
-- policy on group_members (group_members_leave_non_owner) is dropped too. Without it a member could
-- still delete their own membership row straight from the browser, which is exactly the hole this
-- issue is about, so leave_group alone would have changed nothing.
--
-- The zero-balance rule applies to a member leaving by themselves. An owner removing a member who
-- still owes keeps today's behaviour on purpose: it is a product rule, filed separately, and the
-- suite pins that boundary so it stays a decision rather than an accident.

-- 1. leave_group ---------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.leave_group(_group_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', pg_temp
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
      SELECT COALESCE(SUM(s.amount), 0) AS total
      FROM public.settlements s
      WHERE s.group_id = _group_id AND s.from_user = v_uid AND s.status = 'completed'
    ),
    received AS (
      SELECT COALESCE(SUM(s.amount), 0) AS total
      FROM public.settlements s
      WHERE s.group_id = _group_id AND s.to_user = v_uid AND s.status = 'completed'
    ),
    curs AS (
      SELECT currency AS cur FROM g
      UNION
      SELECT cur FROM paid
      UNION
      SELECT cur FROM owed
    )
    SELECT c.cur AS currency,
           COALESCE(p.total, 0) - COALESCE(o.total, 0)
           + CASE WHEN c.cur = (SELECT currency FROM g) THEN (SELECT total FROM sent) ELSE 0 END
           - CASE WHEN c.cur = (SELECT currency FROM g) THEN (SELECT total FROM received) ELSE 0 END
           AS net
    FROM curs c
    LEFT JOIN paid p ON p.cur = c.cur
    LEFT JOIN owed o ON o.cur = c.cur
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

REVOKE ALL ON FUNCTION public.leave_group(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_group(uuid) TO authenticated;

-- 2. create_settlement ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_settlement(_group_id uuid, _to_user uuid, _amount numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', pg_temp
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
  ),
  received AS (
    SELECT COALESCE(SUM(s.amount), 0) AS total
    FROM public.settlements s
    WHERE s.group_id = _group_id AND s.to_user = v_uid AND s.status = 'completed'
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
  INSERT INTO public.settlements (group_id, from_user, to_user, amount, notes, status, created_by)
  VALUES (_group_id, v_uid, _to_user, _amount, 'Settle up', 'pending', v_uid)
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

REVOKE ALL ON FUNCTION public.create_settlement(uuid, uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_settlement(uuid, uuid, numeric) TO authenticated;

-- 3. cancel_settlement ---------------------------------------------------------------------------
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

  SELECT * INTO v_settlement
  FROM public.settlements
  WHERE id = _settlement_id AND from_user = v_uid AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Settlement not found, already processed, or not yours to cancel'
      USING ERRCODE = '23514';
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

REVOKE ALL ON FUNCTION public.cancel_settlement(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_settlement(uuid) TO authenticated;

-- 4. respond_to_settlement: tightened -----------------------------------------------------------------
-- The only path from pending to completed/rejected since #17 dropped the UPDATE policy, and one of the
-- unpinned SECURITY DEFINER functions in #18. Adds the NULL guard, the search_path pin, and the amount
-- re-check: the debt can change between creation and approval (an expense edit, a second settlement),
-- and approving a payment larger than the debt that is left would record money that did not move.
CREATE OR REPLACE FUNCTION public.respond_to_settlement(p_settlement_id uuid, p_action text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', pg_temp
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
    SELECT gr.currency INTO v_currency FROM public.groups gr WHERE gr.id = v_settlement.group_id;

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
    ),
    received AS (
      SELECT COALESCE(SUM(s.amount), 0) AS total
      FROM public.settlements s
      WHERE s.group_id = v_settlement.group_id AND s.to_user = v_settlement.from_user
        AND s.status = 'completed'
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

GRANT EXECUTE ON FUNCTION public.respond_to_settlement(uuid, text) TO authenticated;

-- 5. No client INSERT survives on either table ----------------------------------------------------
-- Both writes above are the only remaining sources of these rows, so the policies that allowed a
-- browser to create them are dropped rather than narrowed. #17's two-action whitelist on activity_log
-- is moot after this, not narrowed: the policy is gone, and the two actions it allowed
-- (settlement_initiated, settlement_deleted) are now written by create_settlement and cancel_settlement.
DROP POLICY IF EXISTS settlements_insert_members ON public.settlements;
DROP POLICY IF EXISTS activity_log_insert_own ON public.activity_log;

-- The same applies to leaving, and this one is not optional: group_members_leave_non_owner lets a
-- member DELETE their own group_members row from the browser, with no money check at all. Leaving that
-- policy in place would make leave_group decorative, because the direct delete would still work. The
-- app no longer deletes that row from the client, and owner removal goes through
-- remove_member_from_group, which is SECURITY DEFINER and does not need a policy.
DROP POLICY IF EXISTS group_members_leave_non_owner ON public.group_members;

-- settlements_sender_cancel goes too. It was the last client write path into settlements: #17 removed
-- the UPDATE policy, this migration removes the INSERT policy, and the DELETE policy is what survived.
-- While it exists a client can delete its own pending row and skip the settlement_deleted audit entry
-- that cancel_settlement now writes, which is the hole #28 is about, and it would have survived #14.
-- The app cancels through the RPC, so nothing legitimate needs it.
DROP POLICY IF EXISTS settlement_sender_cancel ON public.settlements;

-- 6. Guard ----------------------------------------------------------------------------------------
-- Runs on every apply, so CI and the Dev apply fail loudly instead of leaving a half-enforced surface.
DO $$
DECLARE
  v_fn      text;
  v_pinned  text[] := ARRAY['leave_group', 'create_settlement', 'cancel_settlement', 'respond_to_settlement'];
  v_name    text;
  v_config  text[];
  v_secdef  boolean;
  v_ins_pol integer;
BEGIN
  FOREACH v_name IN ARRAY v_pinned LOOP
    SELECT p.prosecdef, p.proconfig
      INTO v_secdef, v_config
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = v_name
    LIMIT 1;

    IF v_secdef IS NULL THEN
      RAISE EXCEPTION 'public.%() is missing', v_name;
    END IF;

    IF NOT v_secdef THEN
      RAISE EXCEPTION 'public.%() must be SECURITY DEFINER', v_name;
    END IF;

    IF v_config IS NULL OR NOT ('search_path=public, pg_temp' = ANY (v_config)) THEN
      RAISE EXCEPTION 'public.%() must pin search_path to public, pg_temp (found %)', v_name, v_config;
    END IF;

    IF pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                           WHERE n.nspname = 'public' AND p.proname = v_name LIMIT 1))
       NOT LIKE '%Not authenticated%' THEN
      RAISE EXCEPTION 'public.%() is missing the NULL-caller guard', v_name;
    END IF;

    IF NOT has_function_privilege('authenticated', v_name || '(' ||
        CASE v_name
          WHEN 'leave_group' THEN 'uuid'
          WHEN 'create_settlement' THEN 'uuid, uuid, numeric'
          WHEN 'cancel_settlement' THEN 'uuid'
          WHEN 'respond_to_settlement' THEN 'uuid, text'
        END || ')', 'EXECUTE') THEN
      RAISE EXCEPTION 'authenticated cannot execute public.%()', v_name;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
       AND has_function_privilege('anon', v_name || '(' ||
        CASE v_name
          WHEN 'leave_group' THEN 'uuid'
          WHEN 'create_settlement' THEN 'uuid, uuid, numeric'
          WHEN 'cancel_settlement' THEN 'uuid'
          WHEN 'respond_to_settlement' THEN 'uuid, text'
        END || ')', 'EXECUTE') THEN
      RAISE EXCEPTION 'anon can execute public.%()', v_name;
    END IF;
  END LOOP;

  SELECT count(*) INTO v_ins_pol
  FROM pg_policy pol
  JOIN pg_class c ON c.oid = pol.polrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname IN ('settlements', 'activity_log') AND pol.polcmd = 'a';

  IF v_ins_pol > 0 THEN
    RAISE EXCEPTION 'a client INSERT policy still exists on settlements or activity_log (% of them)', v_ins_pol;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policy pol
    JOIN pg_class c ON c.oid = pol.polrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'group_members'
      AND pol.polcmd = 'd' AND pol.polname = 'group_members_leave_non_owner'
  ) THEN
    RAISE EXCEPTION 'a member can still delete their own group_members row from the client';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policy pol
    JOIN pg_class c ON c.oid = pol.polrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'settlements' AND pol.polcmd = 'd'
  ) THEN
    RAISE EXCEPTION 'a client can still DELETE a settlement';
  END IF;
END
$$;
