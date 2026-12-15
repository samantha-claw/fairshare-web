-- [DB] Behavioural tests for soft leave (#90): a membership row records when it ended instead of
-- disappearing, so a member who still owes money stays in the group's balances and can still settle.
--
-- The two findings this file pins:
--
--   #90 - an owner removing a member who still owes used to delete the row, and with it the debt: the
--         remaining members' nets stopped summing to zero and nobody could settle with the departed
--         member. Now the row stays with left_at set, the debt stays visible, and the nets still sum
--         to zero.
--   the design record - leaving is a guard at the moment of leaving, not a permanent invariant. A departed member can
--         end up owing again when a pre-leave expense is edited, and they must reappear in the balance
--         and settle list rather than being invisible.
--
-- Every assertion runs as a real role with a real JWT claim. The file runs inside one transaction and
-- rolls back.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/soft_leave.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job.

\set ON_ERROR_STOP on
BEGIN;

-- Fixtures -----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', '11111111-1111-1111-1111-111111111111'),  -- owner of g1
  ('u2', '22222222-2222-2222-2222-222222222222'),  -- member, square, leaves in block 2
  ('u3', '33333333-3333-3333-3333-333333333333'),  -- member, owes 40, removed by the owner in block 3
  ('u4', '44444444-4444-4444-4444-444444444444'),  -- member, square, never leaves
  ('u5', '55555555-5555-5555-5555-555555555555'),  -- not a member at all
  ('g1', '66666666-6666-6666-6666-666666666666'),
  ('e1', '77777777-7777-7777-7777-777777777777'),  -- 100 EGP paid by u1, split u1 60 / u3 40
  ('e2', '88888888-8888-8888-8888-888888888888'),  -- 20 EGP paid by u2, split u2 20 -> u2 is square
  ('e3', '99999999-9999-9999-9999-999999999999'),  -- 10 EGP paid by u1, split u1 5 / u4 5
  ('e4', 'aaaaaaaa-1111-1111-1111-111111111111'),  -- 15 EGP paid by u3 and created by u3: the row the
                                                   -- old edit and delete paths trusted by authorship
  ('s1', 'bbbbbbbb-2222-2222-2222-222222222222');  -- pending settlement u1 -> u3, for the respond path

DELETE FROM public.activity_log WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.settlements WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.expense_splits WHERE expense_id IN (SELECT v FROM t_ids WHERE k IN ('e1','e2','e3','e4'));
DELETE FROM public.expenses WHERE id IN (SELECT v FROM t_ids WHERE k IN ('e1','e2','e3','e4'));
DELETE FROM public.settlements WHERE id = (SELECT v FROM t_ids WHERE k='s1');
DELETE FROM public.group_members WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.groups WHERE id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3','u4','u5'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3','u4','u5'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'u1@example.test', '{"username":"soft_u1"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'u2@example.test', '{"username":"soft_u2"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'u3@example.test', '{"username":"soft_u3"}'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'u4@example.test', '{"username":"soft_u4"}'),
       ((SELECT v FROM t_ids WHERE k='u5'), 'u5@example.test', '{"username":"soft_u5"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'soft_u1', 'Soft U1'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'soft_u2', 'Soft U2'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'soft_u3', 'Soft U3'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'soft_u4', 'Soft U4'),
       ((SELECT v FROM t_ids WHERE k='u5'), 'soft_u5', 'Soft U5')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Soft leave group', (SELECT v FROM t_ids WHERE k='u1'),
        'EGP')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u3'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u4'), 'member')
ON CONFLICT DO NOTHING;

INSERT INTO public.expenses (id, group_id, paid_by, created_by, name, amount, split_type, category, currency)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='g1'),
        (SELECT v FROM t_ids WHERE k='u1'), (SELECT v FROM t_ids WHERE k='u1'), 'Dinner', 100.00, 'exact', 'food', 'EGP'),
       ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='g1'),
        (SELECT v FROM t_ids WHERE k='u2'), (SELECT v FROM t_ids WHERE k='u2'), 'Taxi', 20.00, 'exact', 'transport', 'EGP'),
       ((SELECT v FROM t_ids WHERE k='e3'), (SELECT v FROM t_ids WHERE k='g1'),
        (SELECT v FROM t_ids WHERE k='u1'), (SELECT v FROM t_ids WHERE k='u1'), 'Coffee', 10.00, 'exact', 'food', 'EGP'),
       ((SELECT v FROM t_ids WHERE k='e4'), (SELECT v FROM t_ids WHERE k='g1'),
        (SELECT v FROM t_ids WHERE k='u3'), (SELECT v FROM t_ids WHERE k='u3'), 'Snacks', 15.00, 'exact', 'food', 'EGP')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u1'), 60.00),
       ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u3'), 40.00),
       ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='u2'), 20.00),
       ((SELECT v FROM t_ids WHERE k='e3'), (SELECT v FROM t_ids WHERE k='u1'), 5.00),
       ((SELECT v FROM t_ids WHERE k='e3'), (SELECT v FROM t_ids WHERE k='u4'), 5.00),
       ((SELECT v FROM t_ids WHERE k='e4'), (SELECT v FROM t_ids WHERE k='u3'), 15.00)
ON CONFLICT DO NOTHING;

INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, currency, created_by, status)
VALUES ((SELECT v FROM t_ids WHERE k='s1'), (SELECT v FROM t_ids WHERE k='g1'),
        (SELECT v FROM t_ids WHERE k='u1'), (SELECT v FROM t_ids WHERE k='u3'), 10.00, 'EGP',
        (SELECT v FROM t_ids WHERE k='u1'), 'pending')
ON CONFLICT (id) DO NOTHING;

-- Helpers -----------------------------------------------------------------------------------------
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
GRANT EXECUTE ON FUNCTION pg_temp.call_as(text, uuid, text) TO authenticated, anon;

CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated, anon;

-- Active membership: the question the access guards ask.
CREATE FUNCTION pg_temp.is_member(p_group uuid, p_user uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = p_group AND user_id = p_user AND left_at IS NULL
  );
$$;
GRANT EXECUTE ON FUNCTION pg_temp.is_member(uuid, uuid) TO authenticated, anon;

-- Did this user ever belong: the question history and balances ask.
CREATE FUNCTION pg_temp.was_member(p_group uuid, p_user uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.group_members WHERE group_id = p_group AND user_id = p_user);
$$;
GRANT EXECUTE ON FUNCTION pg_temp.was_member(uuid, uuid) TO authenticated, anon;

-- Membership rows for one user in one group: must be exactly one after any leave/remove/rejoin.
CREATE FUNCTION pg_temp.member_rows(p_group uuid, p_user uuid) RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', pg_temp AS $$
  SELECT count(*)::int FROM public.group_members WHERE group_id = p_group AND user_id = p_user;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.member_rows(uuid, uuid) TO authenticated, anon;

-- Reads group_balances as a fixed member (the owner), because the function answers only an
-- authenticated caller who belongs to the group. The claims are put back afterwards so an assertion
-- helper never leaves a caller behind for the next block.
CREATE FUNCTION pg_temp.net_of(p_group uuid, p_user uuid, p_currency text) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE
  v_prev text := current_setting('request.jwt.claims', true);
  v_net  bigint;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object(
    'sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  SELECT round(gb.net_balance * 100)::bigint INTO v_net
  FROM public.group_balances(p_group) gb
  WHERE gb.user_id = p_user AND gb.currency = p_currency;
  PERFORM set_config('request.jwt.claims', COALESCE(v_prev, '{}'), true);
  RETURN v_net;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.net_of(uuid, uuid, text) TO authenticated, anon;

-- Every participant's net added up: zero means nobody's debt went missing.
CREATE FUNCTION pg_temp.net_sum(p_group uuid, p_currency text) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE
  v_prev text := current_setting('request.jwt.claims', true);
  v_sum  bigint;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object(
    'sub', '11111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  SELECT COALESCE(SUM(round(gb.net_balance * 100)), 0)::bigint INTO v_sum
  FROM public.group_balances(p_group) gb
  WHERE gb.currency = p_currency;
  PERFORM set_config('request.jwt.claims', COALESCE(v_prev, '{}'), true);
  RETURN v_sum;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.net_sum(uuid, text) TO authenticated, anon;

-- Runs a scalar SELECT as a given caller, by claims only, and returns the text result.
CREATE FUNCTION pg_temp.ask(p_uid uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_prev text := current_setting('request.jwt.claims', true);
  v_out  text;
BEGIN
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  EXECUTE p_sql INTO v_out;
  PERFORM set_config('request.jwt.claims', COALESCE(v_prev, '{}'), true);
  RETURN v_out;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.ask(uuid, text) TO authenticated, anon;

-- get_group_details as a given member, by claims only: the caller's role stays the migration role so the
-- assertions can still read the fixture ids.
CREATE FUNCTION pg_temp.details_as(p_user uuid, p_group uuid) RETURNS json
LANGUAGE plpgsql AS $$
DECLARE
  v_prev text := current_setting('request.jwt.claims', true);
  v_out  json;
BEGIN
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  SELECT public.get_group_details(p_group) INTO v_out;
  PERFORM set_config('request.jwt.claims', COALESCE(v_prev, '{}'), true);
  RETURN v_out;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.details_as(uuid, uuid) TO authenticated, anon;

-- 1. the fixture is zero-sum before anything happens ----------------------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
BEGIN
  PERFORM pg_temp.check(pg_temp.net_of(v_g1, v_u1, 'EGP') = 4500,
    'the owner is owed 45.00 EGP: 60.00 paid, 15.00 owed');
  PERFORM pg_temp.check(pg_temp.net_of(v_g1, v_u3, 'EGP') = -4000,
    'u3 owes 40.00 EGP');
  PERFORM pg_temp.check(pg_temp.net_sum(v_g1, 'EGP') = 0, 'and the group sums to zero');
END $$;

-- 2. leaving sets left_at instead of deleting the row ---------------------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_r  text;
  v_left timestamptz;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.leave_group(%L)', v_g1));
  PERFORM pg_temp.check(v_r = 'ok', 'a square member leaves (' || v_r || ')');
  PERFORM pg_temp.check(NOT pg_temp.is_member(v_g1, v_u2), 'and is no longer an active member');
  PERFORM pg_temp.check(pg_temp.was_member(v_g1, v_u2), 'while the row stays behind');
  PERFORM pg_temp.check(pg_temp.member_rows(v_g1, v_u2) = 1, 'exactly one row, not two');

  SELECT left_at INTO v_left FROM public.group_members WHERE group_id = v_g1 AND user_id = v_u2;
  PERFORM pg_temp.check(v_left IS NOT NULL, 'and left_at records when they left');
  PERFORM pg_temp.check(v_left <= now(), 'not in the future');

  PERFORM pg_temp.check(COALESCE(pg_temp.net_of(v_g1, v_u2, 'EGP'), 0) = 0,
    'a departed square member has no balance to show');
  PERFORM pg_temp.check(pg_temp.net_sum(v_g1, 'EGP') = 0, 'and the group still sums to zero');
END $$;

-- 3. #90: an owner may remove a member who still owes, and the debt stays visible ------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_r  text;
BEGIN
  PERFORM pg_temp.check(pg_temp.net_of(v_g1, v_u3, 'EGP') = -4000, 'u3 owes 40.00 EGP before removal');

  v_r := pg_temp.call_as('authenticated', v_u1, format('SELECT public.remove_member_from_group(%L, %L)', v_g1, v_u3));
  PERFORM pg_temp.check(v_r = 'ok', 'the owner removes a member who owes (' || v_r || ')');
  PERFORM pg_temp.check(NOT pg_temp.is_member(v_g1, v_u3), 'they are no longer an active member');
  PERFORM pg_temp.check(pg_temp.was_member(v_g1, v_u3), 'the row stays behind');

  -- The finding itself: before soft leave this returned NULL here and the nets summed to +40.00.
  PERFORM pg_temp.check(pg_temp.net_of(v_g1, v_u3, 'EGP') = -4000,
    'and the 40.00 they owe is still in the group balance');
  PERFORM pg_temp.check(pg_temp.net_sum(v_g1, 'EGP') = 0,
    'so the group still sums to zero instead of the debt vanishing');

  -- Removing them a second time is a quiet no-op, not a second left_at or an error.
  v_r := pg_temp.call_as('authenticated', v_u1, format('SELECT public.remove_member_from_group(%L, %L)', v_g1, v_u3));
  PERFORM pg_temp.check(v_r = 'ok', 'removing an already departed member is a no-op (' || v_r || ')');
  PERFORM pg_temp.check(pg_temp.member_rows(v_g1, v_u3) = 1, 'and does not add a row');
END $$;

-- 4. a departed member can still read the balance and settle it ------------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_r  text;
BEGIN
  PERFORM pg_temp.check(pg_temp.net_of(v_g1, v_u3, 'EGP') = -4000,
    'a departed member still reads their own balance');
  PERFORM pg_temp.check(pg_temp.net_of(v_g1, v_u1, 'EGP') = 4500,
    'and the creditor still reads theirs');

  v_r := pg_temp.call_as('authenticated', v_u3, format('SELECT public.create_settlement(%L, %L, 40.00)', v_g1, v_u1));
  PERFORM pg_temp.check(v_r = 'ok', 'a departed member can still settle what they owe (' || v_r || ')');
END $$;

-- 4b. the predicates are not a membership oracle ---------------------------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u4 uuid := (SELECT v FROM t_ids WHERE k='u4');
  v_u5 uuid := (SELECT v FROM t_ids WHERE k='u5');
BEGIN
  PERFORM pg_temp.check(
    pg_temp.ask(v_u5, format('SELECT public.is_active_member_of(%L, %L)::text', v_g1, v_u4)) = 'false',
    '4b a signed-in stranger gets no answer about someone else''s active membership');
  PERFORM pg_temp.check(
    pg_temp.ask(v_u5, format('SELECT public.was_member_of(%L, %L)::text', v_g1, v_u4)) = 'false',
    '4b nor about whether they were ever a member');
  PERFORM pg_temp.check(
    pg_temp.ask(v_u4, format('SELECT public.is_active_member_of(%L, %L)::text', v_g1, v_u4)) = 'true',
    '4b while a member still gets the answer about themselves');
  PERFORM pg_temp.check(
    pg_temp.ask(v_u1, format('SELECT public.is_active_member_of(%L, %L)::text', v_g1, v_u4)) = 'true',
    '4b and the owner gets it about a member of their group');
END $$;

-- 5. every money write path refuses a departed member --------------------------------------------
-- One block per path, not one representative: the review that produced this asked for the sweep to be
-- proven path by path, because the two paths that were missed were missed by being assumed covered.
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_e4 uuid := (SELECT v FROM t_ids WHERE k='e4');
  v_r  text;
BEGIN
  -- 5a. add_expense_custom_split
  v_r := pg_temp.call_as('authenticated', v_u3, format(
    'SELECT public.add_expense_custom_split(%L, %L, %L, %L::jsonb, %L, %L)',
    v_g1, 'After leaving', 10.00, '[{"user_id":"' || v_u3 || '","amount":10.00}]', 'exact', v_u3));
  PERFORM pg_temp.check(v_r LIKE '%|%not a member%',
    '5a add_expense_custom_split refuses a departed member (' || v_r || ')');

  -- 5b. edit_expense_custom_split, on an expense the departed member created themselves
  v_r := pg_temp.call_as('authenticated', v_u3, format(
    'SELECT public.edit_expense_custom_split(%L, %L, %L, %L, %L::jsonb, %L)',
    v_e4, 'Snacks edited', 15.00, v_u3, '[{"user_id":"' || v_u3 || '","amount":15.00}]', 'exact'));
  PERFORM pg_temp.check(v_r LIKE '42501|%no longer a member%',
    '5b edit_expense_custom_split refuses a departed member (' || v_r || ')');

  -- 5c. delete_expense, same expense: deleting it would take the 15.00 they paid with it
  v_r := pg_temp.call_as('authenticated', v_u3, format('SELECT public.delete_expense(%L)', v_e4));
  PERFORM pg_temp.check(v_r LIKE '42501|%no longer a member%',
    '5c delete_expense refuses a departed member (' || v_r || ')');
  PERFORM pg_temp.check(EXISTS (SELECT 1 FROM public.expenses WHERE id = v_e4),
    '5c and the expense is still there');

  -- 5d. a direct INSERT into expenses, because the RPC is not the only door
  v_r := pg_temp.call_as('authenticated', v_u3, format(
    'INSERT INTO public.expenses (group_id, paid_by, created_by, name, amount, split_type, category) '
    'VALUES (%L, %L, %L, %L, 10.00, %L, %L)',
    v_g1, v_u3, v_u3, 'After leaving', 'exact', 'food'));
  PERFORM pg_temp.check(v_r LIKE '42501|%',
    '5d a direct INSERT into expenses is refused by RLS (' || v_r || ')');

  -- 5e/5f. a direct UPDATE or DELETE of an existing expense: no policy grants either, so the statement
  -- is refused outright rather than silently matching nothing
  v_r := pg_temp.call_as('authenticated', v_u3, format(
    'UPDATE public.expenses SET amount = 1.00 WHERE id = %L', v_e4));
  PERFORM pg_temp.check(v_r LIKE '42501|%',
    '5e a direct UPDATE of an expense is refused (' || v_r || ')');
  PERFORM pg_temp.check(
    (SELECT amount FROM public.expenses WHERE id = v_e4) = 15.00,
    '5e and the amount is unchanged');

  v_r := pg_temp.call_as('authenticated', v_u3, format('DELETE FROM public.expenses WHERE id = %L', v_e4));
  PERFORM pg_temp.check(v_r LIKE '42501|%',
    '5f a direct DELETE of an expense is refused (' || v_r || ')');
  PERFORM pg_temp.check(EXISTS (SELECT 1 FROM public.expenses WHERE id = v_e4),
    '5f and the expense is still there');

  -- 5g. direct INSERTs into the split and settlement tables
  v_r := pg_temp.call_as('authenticated', v_u3, format(
    'INSERT INTO public.expense_splits (expense_id, user_id, amount) VALUES (%L, %L, 1.00)', v_e4, v_u3));
  PERFORM pg_temp.check(v_r LIKE '42501|%',
    '5g a direct INSERT into expense_splits is refused by RLS (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', v_u3, format(
    'INSERT INTO public.settlements (group_id, from_user, to_user, amount, currency, created_by) '
    'VALUES (%L, %L, %L, 1.00, %L, %L)', v_g1, v_u3, v_u1, 'EGP', v_u3));
  PERFORM pg_temp.check(v_r LIKE '42501|%',
    '5g a direct INSERT into settlements is refused by RLS (' || v_r || ')');

  -- 5h. a direct UPDATE of their own membership row: the only UPDATE policy on group_members is the
  -- owner's, so a departed member cannot flip their own left_at back
  v_r := pg_temp.call_as('authenticated', v_u3, format(
    'UPDATE public.group_members SET left_at = NULL WHERE group_id = %L AND user_id = %L', v_g1, v_u3));
  PERFORM pg_temp.check(v_r LIKE '42501|%',
    '5h a direct membership UPDATE is refused for a departed member (' || v_r || ')');
  PERFORM pg_temp.check(NOT pg_temp.is_member(v_g1, v_u3),
    '5h so they cannot undo their own leave');
END $$;

-- 5i. the two paths a departed member is deliberately allowed to use ------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_s1 uuid := (SELECT v FROM t_ids WHERE k='s1');
  v_settlement uuid;
  v_r  text;
BEGIN
  -- cancel_settlement is sender-only, so it can only reach their own pending settlement
  SELECT id INTO v_settlement
  FROM public.settlements
  WHERE group_id = v_g1 AND from_user = v_u3 AND status = 'pending'
  LIMIT 1;
  PERFORM pg_temp.check(v_settlement IS NOT NULL,
    '5i the departed member has a pending settlement from block 4 to cancel');
  v_r := pg_temp.call_as('authenticated', v_u3, format('SELECT public.cancel_settlement(%L)', v_settlement));
  PERFORM pg_temp.check(v_r = 'ok', '5i a departed sender can cancel their own settlement (' || v_r || ')');

  -- respond_to_settlement is recipient-only, so a departed member can answer what is addressed to them
  v_r := pg_temp.call_as('authenticated', v_u3, format('SELECT public.respond_to_settlement(%L, %L)', v_s1, 'reject'));
  PERFORM pg_temp.check(v_r = 'ok', '5i a departed recipient can reject a settlement (' || v_r || ')');
  PERFORM pg_temp.check(
    (SELECT status::text FROM public.settlements WHERE id = v_s1) = 'rejected',
    '5i and it is recorded as rejected');

  -- neither is a way to move someone else's money: a departed non-recipient is refused
  v_r := pg_temp.call_as('authenticated', v_u3, format('SELECT public.respond_to_settlement(%L, %L)', v_s1, 'approve'));
  PERFORM pg_temp.check(v_r LIKE '23514|%',
    '5i a departed member who is not the recipient cannot approve it (' || v_r || ')');
END $$;

-- 5j. account deletion no longer depends on the ledger --------------------------------------------
-- This block used to assert the opposite: that a user with shared money history was refused with
-- CANNOT_DELETE_HAS_SHARED_MONEY, because deleting the profile cascaded the ledger away. #124 removed
-- that wall by keeping the profile and the money rows, so the assertion here is gone rather than
-- weakened, and the replacement rule - the account deletes and the ledger is unchanged - is covered in
-- `supabase/tests/account_deletion.sql`, including the RESTRICT foreign keys that make a stray profile
-- deletion fail loudly.
--
-- u3 keeps its account on purpose: the member-list block below asserts its display name, and u3 is the
-- fixture with the shared history, so deleting it here would test the new rule by breaking a later
-- block. The user with no money history still deletes, which is the half of the old assertion that did
-- not change.
DO $$
DECLARE
  v_u5 uuid := (SELECT v FROM t_ids WHERE k='u5');
  v_r  text;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u5, 'SELECT public.delete_my_account()');
  PERFORM pg_temp.check(v_r = 'ok',
    '5j a user with no group money history can still delete their account (' || v_r || ')');

  PERFORM pg_temp.check(
    (SELECT deleted_at FROM public.profiles WHERE id = v_u5) IS NOT NULL,
    '5j and the deletion is recorded on the profile rather than by removing the row');
END $$;

-- 6. the member list separates active from departed -----------------------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_details json;
  v_members json;
  v_former json;
BEGIN
  SELECT pg_temp.details_as((SELECT v FROM t_ids WHERE k='u1'), v_g1) INTO v_details;

  v_members := v_details->'members';
  v_former  := v_details->'former_members';

  PERFORM pg_temp.check(v_members IS NOT NULL, 'get_group_details still returns the members list');
  PERFORM pg_temp.check(NOT EXISTS (
      SELECT 1 FROM json_array_elements(v_members) m WHERE (m->>'id')::uuid IN (v_u2, v_u3)),
    'the active member list leaves the departed members out');
  PERFORM pg_temp.check(EXISTS (
      SELECT 1 FROM json_array_elements(v_former) f WHERE (f->>'id')::uuid = v_u3),
    'and former_members carries the member who was removed');
  PERFORM pg_temp.check(EXISTS (
      SELECT 1 FROM json_array_elements(v_former) f WHERE (f->>'id')::uuid = v_u2),
    'and the member who left');
END $$;

-- 7. rejoining reuses the row the member left behind ----------------------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_token uuid;
  v_left  timestamptz;
  v_r     text;
BEGIN
  -- #34: the invite link is a live row in public.group_invites now, minted here with a token this
  -- file holds, because the plaintext is never readable back out of the table.
  v_token := gen_random_uuid();
  INSERT INTO public.group_invites (group_id, token_hash, created_by, expires_at)
  SELECT v_g1, sha256(convert_to(v_token::text, 'utf8')), g.owner_id, now() + interval '7 days'
  FROM public.groups g WHERE g.id = v_g1;

  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.join_group_securely(%L, %L)', v_g1, v_token));
  PERFORM pg_temp.check(v_r = 'ok', 'a departed member can rejoin with the invite token (' || v_r || ')');
  PERFORM pg_temp.check(pg_temp.is_member(v_g1, v_u2), 'and is an active member again');
  PERFORM pg_temp.check(pg_temp.member_rows(v_g1, v_u2) = 1, 'with exactly one row, the one they left');

  SELECT left_at INTO v_left FROM public.group_members WHERE group_id = v_g1 AND user_id = v_u2;
  PERFORM pg_temp.check(v_left IS NULL, 'and left_at is cleared');
  PERFORM pg_temp.check(COALESCE(pg_temp.net_of(v_g1, v_u2, 'EGP'), 0) = 0, 'their balance is still zero');
END $$;

ROLLBACK;
