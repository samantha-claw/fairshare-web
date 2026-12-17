-- [DB] #43: the settlement activity rows are written by the server, and a client cannot forge one.
--
-- The issue was filed against a version of the app that inserted `activity_log` rows from the
-- browser with a caller-chosen `action` and `metadata`. That is gone: the settlement RPCs write the
-- rows from the state they just changed, and the client has no insert on the table at all. This file
-- pins the property so it cannot come back silently - a future change that re-granted INSERT on
-- `activity_log`, or that moved the log write back into the client, fails here.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/settlement_activity_log_is_server_side.sql
--
-- What it asserts, in order:
--   1. `authenticated` holds no INSERT on `activity_log`, so a forged row is refused by privilege.
--   2. A settlement created through `create_settlement` produces exactly one `settlement_initiated`
--      row, with `user_id` taken from `auth.uid()` rather than from anything the caller sent, and the
--      metadata carrying the row the function itself wrote.
--   3. Approving it through `respond_to_settlement` adds exactly one `settlement_approved` row, also
--      attributed to the caller rather than to the request body.
--   4. The total number of log rows for that settlement is exactly three - `settlement_recorded` and
--      `settlement_initiated` from the create, `settlement_approved` from the approval - so nothing
--      is duplicated and nothing the client could have added is present.
--
-- CI runs every file in supabase/tests/ in the Migrations job. Needs the Supabase auth helpers and the
-- roles anon and authenticated.

\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated, anon;

CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', 'b1111111-1111-4111-8111-111111111111'),  -- pays, so is owed
  ('u2', 'b2222222-2222-4222-8222-222222222222'),  -- owes 50, so settles
  ('g1', 'b3333333-3333-4333-8333-333333333333'),
  ('e1', 'b4444444-4444-4444-8444-444444444444');

DELETE FROM public.activity_log WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.settlements WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.expense_splits WHERE expense_id = (SELECT v FROM t_ids WHERE k='e1');
DELETE FROM public.expenses WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.group_members WHERE group_id = (SELECT v FROM t_ids WHERE k='g1') OR user_id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2'));
DELETE FROM public.groups WHERE id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'sal_u1@example.test', '{"username":"sal_u1"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'sal_u2@example.test', '{"username":"sal_u2"}');

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'sal_u1', 'SAL U1'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'sal_u2', 'SAL U2')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'SAL group', (SELECT v FROM t_ids WHERE k='u1'), 'EGP');

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member');

-- 100 EGP paid by u1, split 50/50, so u2 owes u1 50 and may settle that much.
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='g1'), 'Dinner', 100.00, 'EGP',
        (SELECT v FROM t_ids WHERE k='u1'), 'equal', (SELECT v FROM t_ids WHERE k='u1'), current_date);

INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u1'), 50.00),
       ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u2'), 50.00);

-- 1. No client insert on the table at all ---------------------------------------------------------
SELECT pg_temp.check(
  NOT has_table_privilege('authenticated', 'public.activity_log', 'INSERT'),
  'authenticated holds no INSERT on activity_log');

SELECT pg_temp.check(
  NOT has_table_privilege('authenticated', 'public.activity_log', 'UPDATE'),
  'authenticated holds no UPDATE on activity_log');

SELECT pg_temp.check(
  NOT has_table_privilege('authenticated', 'public.activity_log', 'DELETE'),
  'authenticated holds no DELETE on activity_log');

-- 2. The RPC writes the row, attributed to the caller ----------------------------------------------
DO $$
DECLARE
  v_u1       uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2       uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_g1       uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_sid      uuid;
  v_n        integer;
  v_meta     jsonb;
  v_actions  text[];
  v_row_user uuid;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_u2, 'role', 'authenticated')::text, true);

  -- The forged write the issue described: refused by privilege, not by a convention.
  BEGIN
    INSERT INTO public.activity_log (group_id, user_id, action, metadata)
    VALUES (v_g1, v_u1, 'settlement_deleted', '{"amount": 9999}'::jsonb);
    PERFORM pg_temp.check(false, 'a client must not be able to forge an activity_log row');
  EXCEPTION WHEN insufficient_privilege THEN
    PERFORM pg_temp.check(true, 'a client cannot forge an activity_log row');
  END;

  v_sid := public.create_settlement(v_g1, v_u1, 50.00);
  PERFORM pg_temp.check(v_sid IS NOT NULL, 'create_settlement returned a settlement id');

  PERFORM set_config('role', 'postgres', true);

  SELECT count(*) INTO v_n FROM public.activity_log
   WHERE group_id = v_g1 AND action = 'settlement_initiated'
     AND (metadata ->> 'settlement_id')::uuid = v_sid;
  PERFORM pg_temp.check(v_n = 1, 'exactly one settlement_initiated row for that settlement');

  SELECT user_id, metadata INTO v_row_user, v_meta FROM public.activity_log
   WHERE group_id = v_g1 AND action = 'settlement_initiated'
     AND (metadata ->> 'settlement_id')::uuid = v_sid;
  PERFORM pg_temp.check(v_row_user = v_u2,
    'the log row is attributed to the caller, not to anything the request carried');
  PERFORM pg_temp.check((v_meta ->> 'amount')::numeric = 50.00,
    'the log row carries the amount the server actually wrote');
  PERFORM pg_temp.check((v_meta ->> 'to_user')::uuid = v_u1,
    'the log row carries the recipient the server actually wrote');

  -- 3. The other half of the flow, also attributed by the server ---------------------------------
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_u1, 'role', 'authenticated')::text, true);

  PERFORM public.respond_to_settlement(v_sid, 'approve');

  PERFORM set_config('role', 'postgres', true);

  SELECT count(*) INTO v_n FROM public.activity_log
   WHERE group_id = v_g1 AND action = 'settlement_approved'
     AND (metadata ->> 'settlement_id')::uuid = v_sid;
  PERFORM pg_temp.check(v_n = 1, 'exactly one settlement_approved row');

  SELECT user_id INTO v_row_user FROM public.activity_log
   WHERE group_id = v_g1 AND action = 'settlement_approved'
     AND (metadata ->> 'settlement_id')::uuid = v_sid;
  PERFORM pg_temp.check(v_row_user = v_u1, 'the approval row is attributed to the approver');

  -- 4. No duplicates and nothing extra ------------------------------------------------------------
  -- The create writes two rows: `settlement_recorded` from the insert trigger and
  -- `settlement_initiated` from the RPC. The approval adds `settlement_approved`. Three is the whole
  -- of it, and the exact set is asserted rather than a count alone.
  SELECT count(*) INTO v_n FROM public.activity_log
   WHERE group_id = v_g1
     AND (metadata ->> 'settlement_id')::uuid = v_sid;
  PERFORM pg_temp.check(v_n = 3, 'exactly three settlement log rows exist for this settlement');

  SELECT array_agg(action::text ORDER BY action::text) INTO v_actions FROM public.activity_log
   WHERE group_id = v_g1
     AND (metadata ->> 'settlement_id')::uuid = v_sid;
  PERFORM pg_temp.check(
    v_actions = ARRAY['settlement_approved','settlement_initiated','settlement_recorded'],
    'the log rows are exactly the three the server writes, and no others');
END $$;

ROLLBACK;
