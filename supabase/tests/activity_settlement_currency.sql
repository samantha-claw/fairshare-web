-- [DB] Behavioural tests for #662: a settlement's activity row carries the currency it was recorded
-- in, and keeps it when the group's currency later moves.
--
-- The case that decides the design is the last one. A group's currency may change once its money is
-- gone - `change_group_currency` refuses while any expense or settlement exists, but the lock is
-- current state, not a history - and the activity rows outlive the rows they describe. So a feed that
-- reads `groups(currency)` relabels history at exactly the moment a group settles up, empties and
-- switches currency. These tests pin the stored value against that.
--
-- Every assertion runs as a real role with a real JWT claim. The file runs inside one transaction and
-- rolls back, so it leaves nothing behind.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/activity_settlement_currency.sql

\set ON_ERROR_STOP on
BEGIN;

-- Fixtures -----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', '13131313-1313-1313-1313-131313131301'),  -- paid the expense, is owed 50
  ('u2', '13131313-1313-1313-1313-131313131302'),  -- owes 50, sends the settlement requests
  ('g1', '13131313-1313-1313-1313-1313131313aa'),
  ('e1', '13131313-1313-1313-1313-1313131313ee');

DELETE FROM public.activity_log WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.settlements WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.expense_splits WHERE expense_id = (SELECT v FROM t_ids WHERE k='e1');
DELETE FROM public.expenses WHERE id = (SELECT v FROM t_ids WHERE k='e1');
DELETE FROM public.group_members WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.groups WHERE id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'as1@example.test', '{"username":"act_cur_u1"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'as2@example.test', '{"username":"act_cur_u2"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'act_cur_u1', 'Act Cur U1'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'act_cur_u2', 'Act Cur U2')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Activity currency', (SELECT v FROM t_ids WHERE k='u1'), 'EGP')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member')
ON CONFLICT DO NOTHING;

INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='g1'), 'Dinner', 100.00, 'EGP',
        (SELECT v FROM t_ids WHERE k='u1'), 'equal', (SELECT v FROM t_ids WHERE k='u1'), current_date)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u1'), 50.00),
       ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u2'), 50.00);

-- Helpers ------------------------------------------------------------------------------------------
CREATE FUNCTION pg_temp.call_as(p_role text, p_uid uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_prev  text := current_setting('role');
  v_state text;
BEGIN
  PERFORM set_config('role', p_role, true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', p_role)::text, true);
  BEGIN
    EXECUTE p_sql;
    v_state := 'ok';
  EXCEPTION WHEN OTHERS THEN
    v_state := SQLSTATE || '|' || SQLERRM;
  END;
  PERFORM set_config('role', v_prev, true);
  RETURN v_state;
END $$;

CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

-- The currency a settlement action recorded, from the newest row for that settlement.
CREATE FUNCTION pg_temp.event_currency(p_group uuid, p_action text, p_settlement uuid) RETURNS text
LANGUAGE sql AS $$
  SELECT metadata->>'currency' FROM public.activity_log
  WHERE group_id = p_group
    AND action = p_action::public.activity_action
    AND metadata->>'settlement_id' = p_settlement::text
  ORDER BY created_at DESC, id DESC
  LIMIT 1;
$$;

-- 1. Every settlement action a user can produce carries the currency --------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_s1 uuid;   -- the approved request
  v_s2 uuid;   -- the cancelled one
  v_s3 uuid;   -- the rejected one
  v_r  text;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.create_settlement(%L, %L, 10.00)', v_g1, v_u1));
  PERFORM pg_temp.check(v_r = 'ok', 'u2 opens a pending request (' || v_r || ')');

  SELECT id INTO v_s1 FROM public.settlements
  WHERE group_id = v_g1 AND from_user = v_u2 AND status = 'pending'
  ORDER BY created_at DESC LIMIT 1;

  PERFORM pg_temp.check(pg_temp.event_currency(v_g1, 'settlement_recorded', v_s1) = 'EGP',
    'settlement_recorded carries the currency the row was stamped with');
  PERFORM pg_temp.check(pg_temp.event_currency(v_g1, 'settlement_initiated', v_s1) = 'EGP',
    'settlement_initiated carries it too');

  v_r := pg_temp.call_as('authenticated', v_u1, format('SELECT public.respond_to_settlement(%L, %L)', v_s1, 'approve'));
  PERFORM pg_temp.check(v_r = 'ok', 'u1 approves it (' || v_r || ')');
  PERFORM pg_temp.check(pg_temp.event_currency(v_g1, 'settlement_approved', v_s1) = 'EGP',
    'settlement_approved carries it');

  -- A third request, refused by the recipient: the reject branch is a separate `jsonb_build_object`,
  -- so it is asserted on its own rather than assumed to match the approve branch next to it.
  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.create_settlement(%L, %L, 5.00)', v_g1, v_u1));
  PERFORM pg_temp.check(v_r = 'ok', 'u2 opens a third request (' || v_r || ')');
  SELECT id INTO v_s3 FROM public.settlements
  WHERE group_id = v_g1 AND from_user = v_u2 AND status = 'pending'
  ORDER BY created_at DESC LIMIT 1;

  v_r := pg_temp.call_as('authenticated', v_u1, format('SELECT public.respond_to_settlement(%L, %L)', v_s3, 'reject'));
  PERFORM pg_temp.check(v_r = 'ok', 'u1 rejects it (' || v_r || ')');
  PERFORM pg_temp.check(pg_temp.event_currency(v_g1, 'settlement_rejected', v_s3) = 'EGP',
    'settlement_rejected carries it, from its own branch');

  -- A second request, cancelled by its sender: the row is gone, so metadata is the only survivor.
  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.create_settlement(%L, %L, 10.00)', v_g1, v_u1));
  PERFORM pg_temp.check(v_r = 'ok', 'u2 opens a second request (' || v_r || ')');
  SELECT id INTO v_s2 FROM public.settlements
  WHERE group_id = v_g1 AND from_user = v_u2 AND status = 'pending'
  ORDER BY created_at DESC LIMIT 1;

  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.cancel_settlement(%L)', v_s2));
  PERFORM pg_temp.check(v_r = 'ok', 'u2 cancels it (' || v_r || ')');
  PERFORM pg_temp.check(NOT EXISTS (SELECT 1 FROM public.settlements WHERE id = v_s2), 'the row is gone');
  PERFORM pg_temp.check(pg_temp.event_currency(v_g1, 'settlement_deleted', v_s2) = 'EGP',
    'settlement_deleted carries the currency of a row that no longer exists');

  -- 2. The group moves currency after its money is gone - the case a join gets wrong -----------------
  -- Every expense and settlement has to be cleared first: that is exactly the condition
  -- `group_currency_guard` checks, and the reason a group's currency and its history can disagree.
  DELETE FROM public.settlements WHERE group_id = v_g1;
  DELETE FROM public.expense_splits WHERE expense_id = (SELECT v FROM t_ids WHERE k='e1');
  DELETE FROM public.expenses WHERE id = (SELECT v FROM t_ids WHERE k='e1');

  -- The operator repair path, the one `20261222180000` documents: unreachable from the app, and the
  -- only way to reach this state - which is what makes it the honest way to prove the point.
  SET LOCAL fairshare.allow_group_currency_change = 'on';
  UPDATE public.groups SET currency = 'USD' WHERE id = v_g1;
  RESET fairshare.allow_group_currency_change;

  PERFORM pg_temp.check((SELECT currency FROM public.groups WHERE id = v_g1) = 'USD',
    'the group now reads USD');
  PERFORM pg_temp.check(pg_temp.event_currency(v_g1, 'settlement_deleted', v_s2) = 'EGP',
    'the settlement_deleted row still says EGP - a join to groups would now say USD');
  PERFORM pg_temp.check(pg_temp.event_currency(v_g1, 'settlement_approved', v_s1) = 'EGP',
    'and so does settlement_approved, whose settlement row was deleted too');

  -- 3. The backfill fills what it can and leaves what it cannot -------------------------------------
  -- A row shaped like the ones this migration had to backfill: no currency key. One points at a
  -- settlement that still exists, one at a settlement that never will again.
  INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, currency, status, created_by)
  VALUES ('13131313-1313-1313-1313-1313131313b1', v_g1, v_u2, v_u1, 7.00, 'USD', 'pending', v_u2);

  INSERT INTO public.activity_log (group_id, user_id, action, metadata)
  VALUES (v_g1, v_u2, 'settlement_initiated',
          jsonb_build_object('settlement_id', '13131313-1313-1313-1313-1313131313b1',
                             'amount', 7.00, 'to_user', v_u1, 'type', 'settlement')),
         (v_g1, v_u2, 'settlement_deleted',
          jsonb_build_object('settlement_id', '13131313-1313-1313-1313-1313131313ff',
                             'amount', 3.00, 'to_user', v_u1, 'type', 'settlement'));

  -- The backfill as the migration runs it.
  WITH target AS (
    SELECT al.id, al.metadata, al.metadata->>'settlement_id' AS settlement_id
    FROM public.activity_log al
    WHERE al.action IN (
            'settlement_recorded'::public.activity_action,
            'settlement_initiated'::public.activity_action,
            'settlement_approved'::public.activity_action,
            'settlement_rejected'::public.activity_action,
            'settlement_deleted'::public.activity_action
          )
      AND al.metadata ? 'settlement_id'
      AND NOT al.metadata ? 'currency'
  )
  UPDATE public.activity_log al
  SET metadata = t.metadata || jsonb_build_object('currency', s.currency)
  FROM target t
  JOIN public.settlements s ON s.id::text = t.settlement_id
  WHERE al.id = t.id;

  PERFORM pg_temp.check(
    (SELECT metadata->>'currency' FROM public.activity_log
      WHERE metadata->>'settlement_id' = '13131313-1313-1313-1313-1313131313b1'
        AND action = 'settlement_initiated') = 'USD',
    'a legacy row whose settlement exists is filled from the settlement');
  PERFORM pg_temp.check(
    (SELECT metadata ? 'currency' FROM public.activity_log
      WHERE metadata->>'settlement_id' = '13131313-1313-1313-1313-1313131313ff'
        AND action = 'settlement_deleted') IS FALSE,
    'a legacy row whose settlement is gone is left without a code rather than guessed');
END $$;

ROLLBACK;
