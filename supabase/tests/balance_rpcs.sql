-- [DB] Behavioural tests for the balance RPCs after #12.
--
-- Every assertion runs as a real role with a real JWT claim, in both directions: the callers the app
-- actually is must get their own numbers, and the callers these functions exist to keep out must be
-- refused. The whole file runs inside one transaction and rolls back, so it leaves nothing behind.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/balance_rpcs.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job.
--
-- It needs the Supabase auth helpers (auth.uid() reading request.jwt.claims), the roles anon,
-- authenticated and service_role, and EXECUTE for authenticated on the two live balance RPCs, which
-- #13 grants. It is not runnable against Dev until the migrations are applied there.

\set ON_ERROR_STOP on
BEGIN;

-- Fixtures ----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', '11111111-1111-1111-1111-111111111111'),  -- owner of g1, paid e1
  ('u2', '22222222-2222-2222-2222-222222222222'),  -- member of g1, owner of g2
  ('u3', '33333333-3333-3333-3333-333333333333'),  -- in no group at all
  ('g1', '44444444-4444-4444-4444-444444444444'),
  ('g2', '55555555-5555-5555-5555-555555555555'),
  ('e1', '66666666-6666-6666-6666-666666666666'),  -- g1, 100 paid by u1
  ('e2', '77777777-7777-7777-7777-777777777777');  -- g2, 50 paid by u2

-- Start from a clean slate: the ids are fixed, so a previous run (or a rolled-back one) may have left
-- rows behind in a state this file does not expect.
DELETE FROM public.expense_splits WHERE expense_id IN (SELECT v FROM t_ids WHERE k IN ('e1','e2'));
DELETE FROM public.expenses WHERE id IN (SELECT v FROM t_ids WHERE k IN ('e1','e2'));
DELETE FROM public.group_members WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2'));
DELETE FROM public.groups WHERE id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2'));
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'u1@example.test', '{"username":"user_one"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'u2@example.test', '{"username":"user_two"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'u3@example.test', '{"username":"user_three"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'user_one', 'User One'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'user_two', 'User Two'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'user_three', 'User Three')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.groups (id, name, owner_id, currency, invite_token, created_at)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Group one', (SELECT v FROM t_ids WHERE k='u1'), 'EGP', gen_random_uuid(), now() - interval '1 day'),
       ((SELECT v FROM t_ids WHERE k='g2'), 'Group two', (SELECT v FROM t_ids WHERE k='u2'), 'EGP', gen_random_uuid(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u2'), 'owner')
ON CONFLICT DO NOTHING;

INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='g1'), 'Dinner', 100.00, 'EGP',
        (SELECT v FROM t_ids WHERE k='u1'), 'equal', (SELECT v FROM t_ids WHERE k='u1'), current_date),
       ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='g2'), 'Taxi', 50.00, 'EGP',
        (SELECT v FROM t_ids WHERE k='u2'), 'equal', (SELECT v FROM t_ids WHERE k='u2'), current_date)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u1'), 60.00),
       ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u2'), 40.00),
       ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='u2'), 50.00);

-- Helpers -----------------------------------------------------------------------------------------
-- Runs a call as the given role and user and returns its result as jsonb, or "SQLSTATE|message" as a
-- text scalar when it raised. A NULL uid means a caller with no JWT, which is the case #12 is about.
CREATE FUNCTION pg_temp.call_as(p_role text, p_uid uuid, p_fn text, p_args text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  v_prev  text := current_setting('role');
  v_out   jsonb;
BEGIN
  PERFORM set_config('role', p_role, true);
  IF p_uid IS NULL THEN
    -- Both spellings the Supabase auth helper reads, cleared, so auth.uid() is NULL.
    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM set_config('request.jwt.claims', '{}', true);
  ELSE
    PERFORM set_config('request.jwt.claims',
      json_build_object('sub', p_uid, 'role', p_role)::text, true);
  END IF;
  BEGIN
    EXECUTE format('SELECT to_jsonb(%s(%s))', p_fn, p_args) INTO v_out;
  EXCEPTION WHEN OTHERS THEN
    v_out := to_jsonb(SQLSTATE || '|' || SQLERRM);
  END;
  PERFORM set_config('role', v_prev, true);
  RETURN v_out;
END $$;

CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  -- IS NOT TRUE, not NOT ok: a NULL result means the assertion could not be evaluated (a subquery
  -- that matched no row, for instance), and NOT NULL is NULL, so the check would pass vacuously.
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

-- #13 removed PUBLIC's default EXECUTE on functions created by the migration role, so the helpers
-- need their own grants for the roles that call them.
GRANT EXECUTE ON FUNCTION pg_temp.call_as(text, uuid, text, text) TO authenticated, anon;
GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated, anon;

-- 1. the two dead functions are gone ---------------------------------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_r  jsonb;
BEGIN
  PERFORM pg_temp.check(
    to_regprocedure('public.get_user_total_balance(uuid)') IS NULL,
    'get_user_total_balance is dropped');
  PERFORM pg_temp.check(
    to_regprocedure('public.get_user_dashboard_balances(uuid)') IS NULL,
    'get_user_dashboard_balances is dropped');

  v_r := pg_temp.call_as('authenticated', v_u1, 'public.get_user_total_balance',
                         quote_literal((SELECT v FROM t_ids WHERE k='u2')) || '::uuid');
  PERFORM pg_temp.check(
    v_r #>> '{}' LIKE '42883|%',
    'calling the dropped total-balance RPC fails with undefined_function: ' || (v_r #>> '{}'));
END $$;

-- 2. anon cannot reach the live balance RPCs at all ------------------------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_r  jsonb;
BEGIN
  PERFORM pg_temp.check(
    NOT has_function_privilege('anon', 'public.get_dashboard_data()', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.get_group_details(uuid)', 'EXECUTE'),
    'anon holds no EXECUTE on either live balance RPC (#13)');

  v_r := pg_temp.call_as('anon', NULL, 'public.get_dashboard_data', '');
  PERFORM pg_temp.check(
    v_r #>> '{}' LIKE '42501|permission denied%',
    'an anon dashboard call is refused at the grant layer: ' || (v_r #>> '{}'));

  v_r := pg_temp.call_as('anon', NULL, 'public.get_group_details', quote_literal(v_g1) || '::uuid');
  PERFORM pg_temp.check(
    v_r #>> '{}' LIKE '42501|permission denied%',
    'an anon group-details call is refused at the grant layer: ' || (v_r #>> '{}'));
END $$;

-- 3. a caller with no JWT is refused by the functions themselves ----------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_r  jsonb;
BEGIN
  v_r := pg_temp.call_as('authenticated', NULL, 'public.get_dashboard_data', '');
  PERFORM pg_temp.check(
    v_r #>> '{}' = '42501|Not authenticated',
    'a dashboard call with no JWT is refused by the function: ' || (v_r #>> '{}'));

  v_r := pg_temp.call_as('authenticated', NULL, 'public.get_group_details', quote_literal(v_g1) || '::uuid');
  PERFORM pg_temp.check(
    v_r #>> '{}' = '42501|Not authenticated',
    'a group-details call with no JWT is refused by the function: ' || (v_r #>> '{}'));
END $$;

-- 4. each caller sees their own numbers and nobody else's -----------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_g2 uuid := (SELECT v FROM t_ids WHERE k='g2');
  v_r  jsonb;
BEGIN
  -- u1 paid 100 in g1 and owes 60 of it: net +40. g2 is not theirs.
  v_r := pg_temp.call_as('authenticated', v_u1, 'public.get_dashboard_data', '');
  PERFORM pg_temp.check(
    jsonb_array_length(v_r -> 'groups') = 1,
    'u1 sees exactly one group on the dashboard');
  PERFORM pg_temp.check(
    (v_r -> 'groups' -> 0 ->> 'group_id')::uuid = v_g1,
    'and it is the group u1 belongs to');
  PERFORM pg_temp.check(
    (v_r -> 'groups' -> 0 ->> 'net_balance')::numeric = 40,
    'u1 net balance is 100 paid minus 60 owed: ' || (v_r -> 'groups' -> 0 ->> 'net_balance'));

  -- u2 owes 40 in g1 and is settled in g2.
  v_r := pg_temp.call_as('authenticated', v_u2, 'public.get_dashboard_data', '');
  PERFORM pg_temp.check(
    jsonb_array_length(v_r -> 'groups') = 2,
    'u2 sees both of their groups');
  PERFORM pg_temp.check(
    (SELECT (g ->> 'net_balance')::numeric FROM jsonb_array_elements(v_r -> 'groups') g
      WHERE (g ->> 'group_id')::uuid = v_g1) = -40,
    'u2 net balance in g1 is minus 40');
  PERFORM pg_temp.check(
    (SELECT (g ->> 'net_balance')::numeric FROM jsonb_array_elements(v_r -> 'groups') g
      WHERE (g ->> 'group_id')::uuid = v_g2) = 0,
    'u2 net balance in g2 is 0');

  -- u3 is in no group, so there is nothing to disclose even though they are signed in.
  v_r := pg_temp.call_as('authenticated', v_u3, 'public.get_dashboard_data', '');
  PERFORM pg_temp.check(
    jsonb_array_length(v_r -> 'groups') = 0,
    'u3 sees no groups and no balances');
END $$;

-- 5. group details: membership is checked, not assumed --------------------------------------------
DO $$
DECLARE
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_r  jsonb;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u3, 'public.get_group_details', quote_literal(v_g1) || '::uuid');
  PERFORM pg_temp.check(
    v_r #>> '{}' LIKE '%Not a member of this group%',
    'a signed-in non-member is refused group details: ' || (v_r #>> '{}'));

  v_r := pg_temp.call_as('authenticated', v_u2, 'public.get_group_details', quote_literal(v_g1) || '::uuid');
  PERFORM pg_temp.check(
    (v_r #>> '{group,id}')::uuid = v_g1,
    'a member gets the group back');
  PERFORM pg_temp.check(
    jsonb_typeof(v_r -> 'balances') = 'array',
    'and a balances array');
  PERFORM pg_temp.check(
    jsonb_array_length(v_r -> 'expenses') = 1,
    'and the group expenses');
END $$;

-- 6. the pin actually stops a temporary table from shadowing public -------------------------------
-- This is the reason the pin names pg_temp and puts it last. A temporary relation is searched before
-- public by default, so a function that leaves it ahead of public can be made to read a table the
-- caller created. A temporary "groups" with the real group's id and a sentinel name stands in for
-- that: the dashboard must still return the real name. With the pin written as 'public' alone this
-- assertion fails and the sentinel comes back instead.
CREATE TEMPORARY TABLE groups (
  id uuid, name text, currency text, owner_id uuid, created_at timestamp with time zone
);
INSERT INTO groups
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'SHADOW', 'XXX',
        (SELECT v FROM t_ids WHERE k='u1'), now() - interval '1 day');

-- The function has already run in this session, so its cached plan may still resolve `groups` the
-- way the earlier calls did. Discarding the plans makes the next call plan fresh against the temp
-- table that now exists, which is the situation a caller creating it would be in.
DISCARD PLANS;

DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_r  jsonb;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u1, 'public.get_dashboard_data', '');
  PERFORM pg_temp.check(
    (SELECT g ->> 'group_name' FROM jsonb_array_elements(v_r -> 'groups') g
      WHERE (g ->> 'group_id')::uuid = v_g1) = 'Group one',
    'a temporary table named groups does not shadow public.groups inside get_dashboard_data');

  v_r := pg_temp.call_as('authenticated', v_u1, 'public.get_group_details', quote_literal(v_g1) || '::uuid');
  PERFORM pg_temp.check(
    v_r #>> '{group,name}' = 'Group one',
    'and the same holds inside get_group_details: ' || coalesce(v_r #>> '{group,name}', v_r #>> '{}'));
END $$;

DROP TABLE groups;

ROLLBACK;
