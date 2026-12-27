-- [API] Behavioural tests for #28: leaving a group and writing settlements are server-enforced.
--
-- Every assertion runs as a real role with a real JWT claim. The first block is the finding itself and
-- fails against the pre-#28 schema, because before this the browser could write both tables directly:
-- a member could delete their own group_members row while owing money, and any signed-in member could
-- insert a settlement with any amount, in any name, in any status.
--
-- The whole file runs inside one transaction and rolls back, so it leaves nothing behind.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/leave_and_settlement.sql
--
-- CI runs every file in supabase/tests on each PR, in the Migrations job.

\set ON_ERROR_STOP on
BEGIN;

-- Fixtures -----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', '11111111-1111-1111-1111-111111111111'),  -- owner of g1, net +50 EGP
  ('u2', '22222222-2222-2222-2222-222222222222'),  -- member, owes 50 EGP
  ('u3', '33333333-3333-3333-3333-333333333333'),  -- member, zero everywhere, leaves in block 3
  ('u4', '44444444-4444-4444-4444-444444444444'),  -- member, zero EGP but owes 20 USD
  ('u5', '55555555-5555-5555-5555-555555555555'),  -- not a member of g1
  ('u6', '66666666-6666-6666-6666-666666666661'),  -- member, is owed 10 EGP
  ('g1', '66666666-6666-6666-6666-666666666666'),
  ('e1', '77777777-7777-7777-7777-777777777777'),  -- 100 EGP, paid by u1, split u1/u2
  ('e2', '88888888-8888-8888-8888-888888888888'),  -- 40 USD, paid by u1, split u1/u4
  ('s1', '99999999-9999-9999-9999-999999999999');  -- pending settlement inserted in block 6

DELETE FROM public.activity_log WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.settlements WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.expense_splits WHERE expense_id IN (SELECT v FROM t_ids WHERE k IN ('e1','e2'));
DELETE FROM public.expenses WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
DELETE FROM public.expenses WHERE id IN (SELECT v FROM t_ids WHERE k IN ('e1','e2'));
-- public.balances is retired (#58): it is archived as balances_archive and nothing writes it.
DELETE FROM public.group_members WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.groups WHERE id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3','u4','u5','u6'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3','u4','u5','u6'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'u1@example.test', '{"username":"leave_u1"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'u2@example.test', '{"username":"leave_u2"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'u3@example.test', '{"username":"leave_u3"}'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'u4@example.test', '{"username":"leave_u4"}'),
       ((SELECT v FROM t_ids WHERE k='u5'), 'u5@example.test', '{"username":"leave_u5"}'),
       ((SELECT v FROM t_ids WHERE k='u6'), 'u6@example.test', '{"username":"leave_u6"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'leave_u1', 'Leave U1'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'leave_u2', 'Leave U2'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'leave_u3', 'Leave U3'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'leave_u4', 'Leave U4'),
       ((SELECT v FROM t_ids WHERE k='u5'), 'leave_u5', 'Leave U5'),
       ((SELECT v FROM t_ids WHERE k='u6'), 'leave_u6', 'Leave U6')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Leave group', (SELECT v FROM t_ids WHERE k='u1'), 'EGP')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u3'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u4'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u6'), 'member')
ON CONFLICT DO NOTHING;

-- e1: 100 EGP paid by u1, split 50/50, so u1 is +50 and u2 is -50.
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='g1'), 'Dinner', 100.00, 'EGP',
        (SELECT v FROM t_ids WHERE k='u1'), 'equal', (SELECT v FROM t_ids WHERE k='u1'), current_date)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u1'), 50.00),
       ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u2'), 50.00);

-- e2: the second currency. validate_expense_currency forces the group's currency on INSERT, so the row
-- is inserted in EGP and moved to USD afterwards, which is how a legacy row can carry a different
-- currency from the group today.
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
VALUES ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='g1'), 'Hotel', 40.00, 'EGP',
        (SELECT v FROM t_ids WHERE k='u1'), 'equal', (SELECT v FROM t_ids WHERE k='u1'), current_date)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='u1'), 20.00),
       ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='u4'), 20.00);
-- [DB] Stage 2B Step 2 added a guard that refuses a currency change on an existing expense, because
-- the amounts are stored in it. This fixture is the one place that has to move a row between
-- currencies on purpose, so it says so: the opt-in is a session setting no app request can reach.
SET LOCAL fairshare.allow_expense_currency_rewrite = 'on';
UPDATE public.expenses SET currency = 'USD' WHERE id = (SELECT v FROM t_ids WHERE k='e2');
SET LOCAL fairshare.allow_expense_currency_rewrite = 'off';

-- e3: 20 EGP paid by u6, split 10/10, so u6 is a creditor (+10) without being the owner.
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', (SELECT v FROM t_ids WHERE k='g1'), 'Taxi', 20.00, 'EGP',
        (SELECT v FROM t_ids WHERE k='u6'), 'equal', (SELECT v FROM t_ids WHERE k='u6'), current_date)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', (SELECT v FROM t_ids WHERE k='u6'), 10.00),
       ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', (SELECT v FROM t_ids WHERE k='u1'), 10.00);

-- Helpers ------------------------------------------------------------------------------------------
-- Runs one statement as a role with a JWT claim (or with no claim when p_uid is NULL) and returns
-- "SQLSTATE|message", or "ok" when it went through.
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
  -- ok IS NOT TRUE, not NOT ok: a NULL result means the assertion could not be evaluated, and
  -- NOT NULL is NULL, which skips the raise and reports a pass (#88 hit exactly that).
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

GRANT EXECUTE ON FUNCTION pg_temp.call_as(text, uuid, text) TO authenticated, anon;
GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated, anon;

-- Active membership, which is what "is a member" means since #90's soft leave: the row stays behind
-- after someone leaves, so a row-exists check no longer answers the access question.
CREATE FUNCTION pg_temp.is_member(p_group uuid, p_user uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = p_group AND user_id = p_user AND left_at IS NULL
  );
$$;
GRANT EXECUTE ON FUNCTION pg_temp.is_member(uuid, uuid) TO authenticated, anon;

-- The other question: was this user ever in the group. True after a leave, false for a stranger.
CREATE FUNCTION pg_temp.was_member(p_group uuid, p_user uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.group_members WHERE group_id = p_group AND user_id = p_user);
$$;
GRANT EXECUTE ON FUNCTION pg_temp.was_member(uuid, uuid) TO authenticated, anon;

CREATE FUNCTION pg_temp.log_count(p_group uuid, p_action text) RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', pg_temp AS $$
  SELECT count(*)::int FROM public.activity_log WHERE group_id = p_group AND action::text = p_action;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.log_count(uuid, text) TO authenticated, anon;

-- 1. The finding: no client write survives on either table -----------------------------------------
DO $$
DECLARE
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_r  text;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u2, format($q$
    INSERT INTO public.settlements (group_id, from_user, to_user, amount, status, created_by)
    VALUES (%L, %L, %L, 999.00, 'pending', %L)$q$, v_g1, v_u2, v_u1, v_u2));
  PERFORM pg_temp.check(v_r LIKE '42501|%',
    'a client INSERT of a pending 999 settlement is refused (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', v_u2, format($q$
    INSERT INTO public.activity_log (group_id, user_id, action, metadata)
    VALUES (%L, %L, 'settlement_initiated', '{}'::jsonb)$q$, v_g1, v_u2));
  PERFORM pg_temp.check(v_r LIKE '42501|%',
    'a client INSERT into activity_log is refused (' || v_r || ')');

  -- RLS DELETE with no applicable policy does not raise: it filters every row, so the statement
  -- reports success and removes nothing. The rule being asserted is that the row survives, not that
  -- the client sees an error.
  v_r := pg_temp.call_as('authenticated', v_u2, format($q$
    DELETE FROM public.group_members WHERE group_id = %L AND user_id = %L$q$, v_g1, v_u2));
  PERFORM pg_temp.check(pg_temp.is_member(v_g1, v_u2),
    'a member owing 50 EGP cannot delete their own membership row (' || v_r || ')');
END $$;

-- 2. Grants and the NULL caller ---------------------------------------------------------------------
DO $$
DECLARE
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_r  text;
BEGIN
  PERFORM pg_temp.check(NOT has_function_privilege('anon', 'public.leave_group(uuid)', 'EXECUTE'),
    'anon holds no EXECUTE on leave_group');
  PERFORM pg_temp.check(NOT has_function_privilege('anon', 'public.create_settlement(uuid, uuid, numeric)', 'EXECUTE'),
    'anon holds no EXECUTE on create_settlement');
  PERFORM pg_temp.check(NOT has_function_privilege('anon', 'public.cancel_settlement(uuid)', 'EXECUTE'),
    'anon holds no EXECUTE on cancel_settlement');

  v_r := pg_temp.call_as('authenticated', NULL, format('SELECT public.leave_group(%L)', v_g1));
  PERFORM pg_temp.check(v_r LIKE '42501|%Not authenticated%',
    'leave_group refuses a caller with no JWT (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', NULL, format('SELECT public.create_settlement(%L, %L, 10)', v_g1, v_u2));
  PERFORM pg_temp.check(v_r LIKE '42501|%Not authenticated%',
    'create_settlement refuses a caller with no JWT (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', NULL, format('SELECT public.cancel_settlement(%L)', v_g1));
  PERFORM pg_temp.check(v_r LIKE '42501|%Not authenticated%',
    'cancel_settlement refuses a caller with no JWT (' || v_r || ')');
END $$;

-- 3. leave_group ------------------------------------------------------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_u4 uuid := (SELECT v FROM t_ids WHERE k='u4');
  v_u5 uuid := (SELECT v FROM t_ids WHERE k='u5');
  v_u6 uuid := (SELECT v FROM t_ids WHERE k='u6');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_r  text;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.leave_group(%L)', v_g1));
  PERFORM pg_temp.check(v_r LIKE '23514|%50.00 EGP%',
    'a member owing 50 EGP is refused and the message names the amount and currency (' || v_r || ')');
  PERFORM pg_temp.check(pg_temp.is_member(v_g1, v_u2), 'and is still a member');

  v_r := pg_temp.call_as('authenticated', v_u4, format('SELECT public.leave_group(%L)', v_g1));
  PERFORM pg_temp.check(v_r LIKE '23514|%USD%',
    'a member who is settled in EGP but owes 20 USD is refused, naming USD (' || v_r || ')');
  PERFORM pg_temp.check(pg_temp.is_member(v_g1, v_u4), 'and is still a member');

  v_r := pg_temp.call_as('authenticated', v_u6, format('SELECT public.leave_group(%L)', v_g1));
  PERFORM pg_temp.check(v_r LIKE '23514|%10.00 EGP%',
    'a member who is owed 10 EGP is refused as well, naming the amount (' || v_r || ')');
  PERFORM pg_temp.check(pg_temp.is_member(v_g1, v_u6), 'and is still a member');

  v_r := pg_temp.call_as('authenticated', v_u1, format('SELECT public.leave_group(%L)', v_g1));
  PERFORM pg_temp.check(v_r LIKE '42501|%owner%',
    'the owner cannot leave (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', v_u5, format('SELECT public.leave_group(%L)', v_g1));
  PERFORM pg_temp.check(v_r = 'ok',
    'a non-member call returns quietly, because the end state already holds (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', v_u3, 'SELECT public.leave_group(NULL)');
  PERFORM pg_temp.check(v_r LIKE '22004|%',
    'a NULL group id is refused (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', v_u3, format('SELECT public.leave_group(%L)', v_g1));
  PERFORM pg_temp.check(v_r = 'ok', 'a member with a zero balance can leave (' || v_r || ')');
  PERFORM pg_temp.check(NOT pg_temp.is_member(v_g1, v_u3), 'and they are no longer an active member');
  PERFORM pg_temp.check(pg_temp.was_member(v_g1, v_u3),
    'while the row stays behind, so their splits and balances keep a name (#90)');
END $$;

-- 4. create_settlement ------------------------------------------------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_u4 uuid := (SELECT v FROM t_ids WHERE k='u4');
  v_u5 uuid := (SELECT v FROM t_ids WHERE k='u5');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_r  text;
  v_row RECORD;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.create_settlement(%L, %L, 50.00)', v_g1, v_u1));
  PERFORM pg_temp.check(v_r = 'ok', 'a debtor may record a settlement of exactly what they owe (' || v_r || ')');

  SELECT from_user, to_user, created_by, status::text AS status, notes, amount
    INTO v_row FROM public.settlements
    WHERE group_id = v_g1 AND from_user = v_u2 ORDER BY created_at DESC LIMIT 1;
  PERFORM pg_temp.check(v_row.from_user = v_u2 AND v_row.created_by = v_u2,
    'the sender and creator are the caller, not client-chosen');
  PERFORM pg_temp.check(v_row.status = 'pending', 'the status is pending, not client-chosen');
  PERFORM pg_temp.check(v_row.notes = 'Settle up', 'the notes are fixed by the server');
  PERFORM pg_temp.check(pg_temp.log_count(v_g1, 'settlement_initiated') = 1,
    'the server wrote the settlement_initiated log row');

  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.create_settlement(%L, %L, 50.01)', v_g1, v_u1));
  PERFORM pg_temp.check(v_r LIKE '23514|%more than you owe%',
    'an amount above the debt is refused (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', v_u1, format('SELECT public.create_settlement(%L, %L, 10)', v_g1, v_u2));
  PERFORM pg_temp.check(v_r LIKE '22023|%do not owe%',
    'a creditor cannot create a settlement (' || v_r || ')');

  -- u4 owes 20 USD but nothing in EGP, and the bound is computed in the group's currency, so this is
  -- both "no debt in this currency" and the currency-scoping check.
  v_r := pg_temp.call_as('authenticated', v_u4, format('SELECT public.create_settlement(%L, %L, 10)', v_g1, v_u1));
  PERFORM pg_temp.check(v_r LIKE '22023|%do not owe%',
    'a member with no debt in the group currency cannot create a settlement (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.create_settlement(%L, %L, 0)', v_g1, v_u1));
  PERFORM pg_temp.check(v_r LIKE '22023|%greater than zero%', 'zero is refused (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.create_settlement(%L, %L, -5)', v_g1, v_u1));
  PERFORM pg_temp.check(v_r LIKE '22023|%greater than zero%', 'a negative amount is refused (' || v_r || ')');

  -- The rule is the currency's own exponent now, not a literal two, so the sentence names the exponent
  -- and the currency. EGP's exponent is 2, which is what this case has always meant.
  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.create_settlement(%L, %L, 10.005)', v_g1, v_u1));
  PERFORM pg_temp.check(v_r LIKE '22023|%more than 2 decimals in EGP%', 'three decimals are refused (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.create_settlement(%L, %L, 10)', v_g1, v_u2));
  PERFORM pg_temp.check(v_r LIKE '22023|%yourself%', 'settling to yourself is refused (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.create_settlement(%L, %L, 10)', v_g1, v_u5));
  PERFORM pg_temp.check(v_r LIKE '22023|%not a member%', 'a non-member recipient is refused (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.create_settlement(%L, NULL, 10)', v_g1));
  PERFORM pg_temp.check(v_r LIKE '22004|%', 'a NULL recipient is refused (' || v_r || ')');
END $$;

-- 5. cancel_settlement ------------------------------------------------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_s  uuid;
  v_r  text;
BEGIN
  SELECT id INTO v_s FROM public.settlements
  WHERE group_id = v_g1 AND from_user = v_u2 AND status = 'pending'
  ORDER BY created_at DESC LIMIT 1;

  v_r := pg_temp.call_as('authenticated', v_u1, format('SELECT public.cancel_settlement(%L)', v_s));
  PERFORM pg_temp.check(v_r LIKE '23514|%not yours%',
    'the recipient cannot cancel the sender''s request (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.cancel_settlement(%L)', v_s));
  PERFORM pg_temp.check(v_r = 'ok', 'the sender can cancel their own pending request (' || v_r || ')');
  PERFORM pg_temp.check(NOT EXISTS (SELECT 1 FROM public.settlements WHERE id = v_s),
    'the row is gone');
  PERFORM pg_temp.check(pg_temp.log_count(v_g1, 'settlement_deleted') = 1,
    'the server wrote the settlement_deleted log row');

  -- #421: a second cancel is no longer the same code as a refusal. It reports P0253, "there is nothing
  -- pending of yours to cancel", which the app treats as success and refreshes; 23514 stays for "not
  -- yours" and is asserted in cancel_settlement_codes.sql.
  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.cancel_settlement(%L)', v_s));
  PERFORM pg_temp.check(v_r LIKE 'P0253|%', 'cancelling it twice reports the dedicated code (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', v_u2, 'SELECT public.cancel_settlement(NULL)');
  PERFORM pg_temp.check(v_r LIKE '22004|%', 'a NULL settlement id is refused (' || v_r || ')');

  -- The client DELETE policy is gone too, so a direct delete cannot remove the row and skip the
  -- settlement_deleted audit entry. As with group_members, RLS filters rather than raising.
  PERFORM pg_temp.check(
    pg_temp.call_as('authenticated', v_u2, format('SELECT public.create_settlement(%L, %L, 5.00)', v_g1, v_u1)) = 'ok',
    'a fresh pending settlement exists for the DELETE attempt');
  SELECT id INTO v_s FROM public.settlements
  WHERE group_id = v_g1 AND from_user = v_u2 AND status = 'pending' ORDER BY created_at DESC LIMIT 1;

  v_r := pg_temp.call_as('authenticated', v_u2, format('DELETE FROM public.settlements WHERE id = %L', v_s));
  PERFORM pg_temp.check(EXISTS (SELECT 1 FROM public.settlements WHERE id = v_s),
    'a client DELETE cannot remove a pending settlement (' || v_r || ')');
END $$;

-- 6. respond_to_settlement: the debt is re-checked at approval --------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_e1 uuid := (SELECT v FROM t_ids WHERE k='e1');
  v_s1 uuid := (SELECT v FROM t_ids WHERE k='s1');
  v_r  text;
  v_st text;
BEGIN
  INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, status, created_by)
  VALUES (v_s1, v_g1, v_u2, v_u1, 50.00, 'pending', v_u2);

  -- The debt shrinks after the request was made: an expense edit leaves u2 owing 10, not 50.
  UPDATE public.expense_splits SET amount = 10.00
  WHERE expense_id = v_e1 AND user_id = v_u2;

  v_r := pg_temp.call_as('authenticated', NULL,
    format('SELECT public.respond_to_settlement(%L, %L)', v_s1, 'approve'));
  PERFORM pg_temp.check(v_r LIKE '42501|%Not authenticated%',
    'approval refuses a caller with no JWT (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', v_u1,
    format('SELECT public.respond_to_settlement(%L, %L)', v_s1, 'approve'));
  PERFORM pg_temp.check(v_r LIKE '23514|%changed%',
    'approval is refused when the debt no longer covers the amount (' || v_r || ')');
  SELECT status::text INTO v_st FROM public.settlements WHERE id = v_s1;
  PERFORM pg_temp.check(v_st = 'pending', 'and the settlement stays pending');

  -- The amount is corrected to what is actually owed, and approval goes through.
  UPDATE public.settlements SET amount = 10.00 WHERE id = v_s1;
  v_r := pg_temp.call_as('authenticated', v_u1,
    format('SELECT public.respond_to_settlement(%L, %L)', v_s1, 'approve'));
  PERFORM pg_temp.check(v_r = 'ok', 'approval succeeds when the debt covers it (' || v_r || ')');
  SELECT status::text INTO v_st FROM public.settlements WHERE id = v_s1;
  PERFORM pg_temp.check(v_st = 'completed', 'and the settlement is completed');

  INSERT INTO public.settlements (group_id, from_user, to_user, amount, status, created_by)
  VALUES (v_g1, v_u2, v_u1, 5.00, 'pending', v_u2);
  v_r := pg_temp.call_as('authenticated', v_u1, format($q$
    SELECT public.respond_to_settlement(id, 'reject') FROM public.settlements
    WHERE group_id = %L AND status = 'pending' LIMIT 1$q$, v_g1));
  PERFORM pg_temp.check(v_r = 'ok', 'rejection still works (' || v_r || ')');
END $$;

-- 7. The boundary: owner removal of a member who owes is unchanged ----------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u4 uuid := (SELECT v FROM t_ids WHERE k='u4');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_r  text;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u1,
    format('SELECT public.remove_member_from_group(%L, %L)', v_g1, v_u4));
  PERFORM pg_temp.check(v_r = 'ok',
    'the owner can still remove a member who owes 20 USD, by decision on #28 (' || v_r || ')');
  PERFORM pg_temp.check(NOT pg_temp.is_member(v_g1, v_u4), 'and that member is gone');
END $$;

-- 8. Shape, asserted from the catalog ---------------------------------------------------------------
DO $$
DECLARE
  v_rec     RECORD;
  v_missing text;
BEGIN
  FOR v_rec IN
    SELECT p.proname, p.prosecdef, p.proconfig, p.oid
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('leave_group', 'create_settlement', 'cancel_settlement', 'respond_to_settlement')
  LOOP
    PERFORM pg_temp.check(v_rec.prosecdef, v_rec.proname || ' is SECURITY DEFINER');
    PERFORM pg_temp.check(v_rec.proconfig @> ARRAY['search_path=public, pg_temp'],
      v_rec.proname || ' pins search_path to public, pg_temp');
    PERFORM pg_temp.check(pg_get_functiondef(v_rec.oid) LIKE '%Not authenticated%',
      v_rec.proname || ' carries the NULL-caller guard');
  END LOOP;

  SELECT string_agg(x, ',') INTO v_missing
  FROM unnest(ARRAY['leave_group','create_settlement','cancel_settlement','respond_to_settlement']) x
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = x
  );
  PERFORM pg_temp.check(v_missing IS NULL, 'all four functions exist');

  PERFORM pg_temp.check(
    NOT EXISTS (
      SELECT 1 FROM pg_policy pol
      JOIN pg_class c ON c.oid = pol.polrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname IN ('settlements','activity_log') AND pol.polcmd = 'a'
    ),
    'no client INSERT policy remains on settlements or activity_log');

  PERFORM pg_temp.check(
    NOT EXISTS (
      SELECT 1 FROM pg_policy pol
      JOIN pg_class c ON c.oid = pol.polrelid
      WHERE c.relname = 'group_members' AND pol.polcmd = 'd' AND pol.polname = 'group_members_leave_non_owner'
    ),
    'no client DELETE policy remains for a member leaving');

  PERFORM pg_temp.check(
    NOT EXISTS (
      SELECT 1 FROM pg_policy pol
      JOIN pg_class c ON c.oid = pol.polrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = 'settlements' AND pol.polcmd = 'd'
    ),
    'no client DELETE policy remains on settlements');
END $$;

ROLLBACK;
