-- [DB] Behavioural tests for #421: cancelling a settlement that is already gone, or no longer pending,
-- reports a code the app can act on, while a settlement that is not yours still reports 23514.
--
-- Before this, one 23514 covered three situations in one sentence, so the client could not treat
-- "already handled" as success without also swallowing a real refusal. The case that matters is the
-- second one below: the same settlement cancelled twice, which is what happens when two devices (or
-- two taps) cancel the same pending request, and which used to leave the row on screen with a failure
-- toast.
--
-- Every assertion runs as a real role with a real JWT claim. The file runs inside one transaction and
-- rolls back, so it leaves nothing behind.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/cancel_settlement_codes.sql

\set ON_ERROR_STOP on
BEGIN;

-- Fixtures -----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', '12121212-1212-1212-1212-121212121201'),  -- paid the expense, is owed 50
  ('u2', '12121212-1212-1212-1212-121212121202'),  -- owes 50, sends the settlement requests
  ('u3', '12121212-1212-1212-1212-121212121203'),  -- member of the group, party to nothing
  ('g1', '12121212-1212-1212-1212-1212121212aa'),
  ('e1', '12121212-1212-1212-1212-1212121212ee');

DELETE FROM public.activity_log WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.settlements WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.expense_splits WHERE expense_id = (SELECT v FROM t_ids WHERE k='e1');
DELETE FROM public.expenses WHERE id = (SELECT v FROM t_ids WHERE k='e1');
DELETE FROM public.group_members WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.groups WHERE id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'cs1@example.test', '{"username":"cancel_u1"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'cs2@example.test', '{"username":"cancel_u2"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'cs3@example.test', '{"username":"cancel_u3"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'cancel_u1', 'Cancel U1'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'cancel_u2', 'Cancel U2'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'cancel_u3', 'Cancel U3')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Cancel codes', (SELECT v FROM t_ids WHERE k='u1'), 'EGP')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u3'), 'member')
ON CONFLICT DO NOTHING;

-- 100 EGP paid by u1, split evenly, so u2 owes u1 50 and has room for the requests below.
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
  IF p_uid IS NULL THEN
    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM set_config('request.jwt.claims', '{}', true);
  ELSE
    PERFORM set_config('request.jwt.claims',
      json_build_object('sub', p_uid, 'role', p_role)::text, true);
  END IF;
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

CREATE FUNCTION pg_temp.log_count(p_group uuid, p_action text) RETURNS int
LANGUAGE sql AS $$
  SELECT count(*)::int FROM public.activity_log
  WHERE group_id = p_group AND action = p_action::activity_action;
$$;

-- 1. The case #421 is about: the second cancel of the same request -----------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_s  uuid;
  v_r  text;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.create_settlement(%L, %L, 10.00)', v_g1, v_u1));
  PERFORM pg_temp.check(v_r = 'ok', 'u2 opens a pending request (' || v_r || ')');

  SELECT id INTO v_s FROM public.settlements
  WHERE group_id = v_g1 AND from_user = v_u2 AND status = 'pending'
  ORDER BY created_at DESC LIMIT 1;

  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.cancel_settlement(%L)', v_s));
  PERFORM pg_temp.check(v_r = 'ok', 'the sender cancels their own pending request (' || v_r || ')');
  PERFORM pg_temp.check(NOT EXISTS (SELECT 1 FROM public.settlements WHERE id = v_s), 'the row is gone');

  -- The defect: this used to be 23514, the same code as a refusal, so the app had to show a failure
  -- and leave the row on screen.
  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.cancel_settlement(%L)', v_s));
  PERFORM pg_temp.check(v_r LIKE 'P0253|%',
    'cancelling it a second time reports the dedicated code, not 23514 (' || v_r || ')');
END $$;

-- 2. A settlement that is no longer pending, and one that never existed ------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_s  uuid;
  v_r  text;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.create_settlement(%L, %L, 5.00)', v_g1, v_u1));
  PERFORM pg_temp.check(v_r = 'ok', 'u2 opens a second request (' || v_r || ')');

  SELECT id INTO v_s FROM public.settlements
  WHERE group_id = v_g1 AND from_user = v_u2 AND status = 'pending'
  ORDER BY created_at DESC LIMIT 1;

  v_r := pg_temp.call_as('authenticated', v_u1, format('SELECT public.respond_to_settlement(%L, %L)', v_s, 'approve'));
  PERFORM pg_temp.check(v_r = 'ok', 'u1 approves it (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.cancel_settlement(%L)', v_s));
  PERFORM pg_temp.check(v_r LIKE 'P0253|%',
    'cancelling an approved settlement reports the dedicated code (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', v_u2,
    format('SELECT public.cancel_settlement(%L)', '00000000-0000-4000-8000-00000000dead'));
  PERFORM pg_temp.check(v_r LIKE 'P0253|%',
    'cancelling an id that does not exist reports the dedicated code (' || v_r || ')');
END $$;

-- 3. What must stay an error --------------------------------------------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_s  uuid;
  v_r  text;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.create_settlement(%L, %L, 1.00)', v_g1, v_u1));
  PERFORM pg_temp.check(v_r = 'ok', 'u2 opens a third request (' || v_r || ')');

  SELECT id INTO v_s FROM public.settlements
  WHERE group_id = v_g1 AND from_user = v_u2 AND status = 'pending'
  ORDER BY created_at DESC LIMIT 1;

  v_r := pg_temp.call_as('authenticated', v_u1, format('SELECT public.cancel_settlement(%L)', v_s));
  PERFORM pg_temp.check(v_r LIKE '23514|%not yours%',
    'the recipient cancelling the sender''s request is still refused with 23514 (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', v_u3, format('SELECT public.cancel_settlement(%L)', v_s));
  PERFORM pg_temp.check(v_r LIKE '23514|%',
    'a member who is party to nothing gets 23514, not the success code (' || v_r || ')');

  PERFORM pg_temp.check(EXISTS (SELECT 1 FROM public.settlements WHERE id = v_s),
    'and the row is still there after both refusals');

  v_r := pg_temp.call_as('authenticated', v_u2, 'SELECT public.cancel_settlement(NULL)');
  PERFORM pg_temp.check(v_r LIKE '22004|%', 'a NULL settlement id is refused (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', NULL, format('SELECT public.cancel_settlement(%L)', v_s));
  PERFORM pg_temp.check(v_r LIKE '42501|%Not authenticated%',
    'a caller with no JWT is refused (' || v_r || ')');

  PERFORM pg_temp.check(NOT has_function_privilege('anon', 'public.cancel_settlement(uuid)', 'EXECUTE'),
    'anon holds no EXECUTE on cancel_settlement');

  -- The successful path still writes its audit row: one cancel above went through.
  PERFORM pg_temp.check(pg_temp.log_count(v_g1, 'settlement_deleted') = 1,
    'exactly one settlement_deleted entry, written by the one cancellation that succeeded');
END $$;

ROLLBACK;
