-- [DB] Behavioural tests for delete_expense after #10.
--
-- Every assertion runs as a real role with a real JWT claim, in both directions: the caller the app
-- actually is must be able to delete, and the callers the guard exists to stop must be refused with
-- the row still there. The whole file runs inside one transaction and rolls back, so it leaves
-- nothing behind.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/delete_expense.sql
--
-- CI runs the rls_write_policies suite in the Migrations job; this file needs the same step added
-- (it is the ci.yml owner's call, see the PR).
--
-- It needs the Supabase auth helpers (auth.uid() reading request.jwt.claims), the roles anon,
-- authenticated and service_role, and EXECUTE for authenticated on public.delete_expense, which
-- #13 grants. It is not runnable against Dev until the migrations are applied there.

\set ON_ERROR_STOP on
BEGIN;

-- Fixtures ----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1',  '11111111-1111-1111-1111-111111111111'),  -- owner of g1, not the creator of e1
  ('u2',  '22222222-2222-2222-2222-222222222222'),  -- member of g1, creator of e1 and e2
  ('u3',  '33333333-3333-3333-3333-333333333333'),  -- in no group with u1/u2, owns g2
  ('g1',  '44444444-4444-4444-4444-444444444444'),
  ('g2',  '55555555-5555-5555-5555-555555555555'),
  ('e1',  '66666666-6666-6666-6666-666666666666'),  -- in g1, created by u2
  ('e2',  '77777777-7777-7777-7777-777777777777'),  -- in g1, created by u2, deleted by the owner
  ('e3',  '88888888-8888-8888-8888-888888888888'),  -- in g2, created by u3
  ('none','99999999-9999-9999-9999-999999999999');  -- never inserted

-- Start from a clean slate: the ids are fixed, so a previous run (or a rolled-back one) may have left
-- rows behind in a state this file does not expect.
DELETE FROM public.expense_splits WHERE expense_id IN (SELECT v FROM t_ids WHERE k IN ('e1','e2','e3'));
DELETE FROM public.expenses WHERE id IN (SELECT v FROM t_ids WHERE k IN ('e1','e2','e3'));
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

INSERT INTO public.groups (id, name, owner_id, currency, invite_token)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Group one', (SELECT v FROM t_ids WHERE k='u1'), 'EGP', gen_random_uuid()),
       ((SELECT v FROM t_ids WHERE k='g2'), 'Group two', (SELECT v FROM t_ids WHERE k='u3'), 'EGP', gen_random_uuid())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u3'), 'owner')
ON CONFLICT DO NOTHING;

INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='g1'), 'Dinner', 100.00, 'EGP',
        (SELECT v FROM t_ids WHERE k='u2'), 'equal', (SELECT v FROM t_ids WHERE k='u2'), current_date),
       ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='g1'), 'Taxi', 50.00, 'EGP',
        (SELECT v FROM t_ids WHERE k='u2'), 'equal', (SELECT v FROM t_ids WHERE k='u2'), current_date),
       ((SELECT v FROM t_ids WHERE k='e3'), (SELECT v FROM t_ids WHERE k='g2'), 'Hotel', 300.00, 'EGP',
        (SELECT v FROM t_ids WHERE k='u3'), 'equal', (SELECT v FROM t_ids WHERE k='u3'), current_date)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u1'), 50.00),
       ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u2'), 50.00),
       ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='u1'), 25.00),
       ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='u2'), 25.00),
       ((SELECT v FROM t_ids WHERE k='e3'), (SELECT v FROM t_ids WHERE k='u3'), 300.00);

-- Helpers -----------------------------------------------------------------------------------------
-- Calls delete_expense as the given role and user, and returns "SQLSTATE|message", or "ok" when the
-- call went through. A NULL uid means a caller with no JWT, which is the case #10 is about.
CREATE FUNCTION pg_temp.attempt(p_role text, p_uid uuid, p_expense uuid) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_prev  text := current_setting('role');
  v_state text;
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
    PERFORM public.delete_expense(p_expense);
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
  -- IS NOT TRUE, not NOT ok: a NULL result means the assertion could not be evaluated, and NOT NULL
  -- is NULL, so the check would report a pass.
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

-- #13 removed PUBLIC's default EXECUTE on functions created by the migration role, so the helpers
-- need their own grants for the roles that call them.
GRANT EXECUTE ON FUNCTION pg_temp.attempt(text, uuid, uuid) TO authenticated, anon;
GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated, anon;

CREATE FUNCTION pg_temp.expense_exists(p_expense uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER AS $$
  SELECT EXISTS (SELECT 1 FROM public.expenses WHERE id = p_expense);
$$;
GRANT EXECUTE ON FUNCTION pg_temp.expense_exists(uuid) TO authenticated, anon;

-- 1. anon: refused before it ever reaches the function -------------------------------------------
DO $$
DECLARE
  v_e1 uuid := (SELECT v FROM t_ids WHERE k='e1');
  v_r  text;
BEGIN
  PERFORM pg_temp.check(
    NOT has_function_privilege('anon', 'public.delete_expense(uuid)', 'EXECUTE'),
    'anon holds no EXECUTE on delete_expense (#13)');

  v_r := pg_temp.attempt('anon', NULL, v_e1);
  PERFORM pg_temp.check(
    v_r LIKE '42501|permission denied%',
    'an anon caller is refused at the grant layer: ' || v_r);

  PERFORM pg_temp.check(
    pg_temp.expense_exists(v_e1),
    'the expense survives an anon delete attempt');
END $$;

-- 2. the guard itself: a caller with no JWT, on a role that does hold EXECUTE ---------------------
DO $$
DECLARE
  v_e1 uuid := (SELECT v FROM t_ids WHERE k='e1');
  v_r  text;
BEGIN
  v_r := pg_temp.attempt('authenticated', NULL, v_e1);
  PERFORM pg_temp.check(
    v_r = '42501|Not authenticated',
    'a caller with no JWT is refused by the function itself, not by a grant: ' || v_r);

  PERFORM pg_temp.check(
    pg_temp.expense_exists(v_e1),
    'the expense survives a NULL-caller delete');
END $$;

-- 3. a signed-in user in no group with the expense ------------------------------------------------
DO $$
DECLARE
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_e1 uuid := (SELECT v FROM t_ids WHERE k='e1');
  v_r  text;
BEGIN
  v_r := pg_temp.attempt('authenticated', v_u3, v_e1);
  PERFORM pg_temp.check(
    v_r LIKE '42501|%' AND v_r NOT LIKE '%Not authenticated%',
    'an outsider is refused by the authorization check: ' || v_r);

  PERFORM pg_temp.check(
    pg_temp.expense_exists(v_e1),
    'the expense survives an outsider delete');
END $$;

-- 4. the creator can still delete -----------------------------------------------------------------
DO $$
DECLARE
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_e1 uuid := (SELECT v FROM t_ids WHERE k='e1');
  v_r  text;
  n    integer;
BEGIN
  v_r := pg_temp.attempt('authenticated', v_u2, v_e1);
  PERFORM pg_temp.check(v_r = 'ok', 'the creator deletes their own expense: ' || v_r);
  PERFORM pg_temp.check(NOT pg_temp.expense_exists(v_e1), 'the expense row is gone');
  SELECT count(*) INTO n FROM public.expense_splits WHERE expense_id = v_e1;
  PERFORM pg_temp.check(n = 0, 'its splits are gone too');
END $$;

-- 5. the group owner can still delete an expense someone else created ----------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_e2 uuid := (SELECT v FROM t_ids WHERE k='e2');
  v_r  text;
BEGIN
  v_r := pg_temp.attempt('authenticated', v_u1, v_e2);
  PERFORM pg_temp.check(v_r = 'ok', 'the group owner deletes a member''s expense: ' || v_r);
  PERFORM pg_temp.check(NOT pg_temp.expense_exists(v_e2), 'that expense row is gone');
END $$;

-- 6. an owner of a different group is not an owner here ------------------------------------------
DO $$
DECLARE
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_e2 uuid := (SELECT v FROM t_ids WHERE k='e2');
  v_r  text;
BEGIN
  -- e2 is already gone, so this asserts the missing-row behaviour rather than authorization: it must
  -- raise, not report success after deleting nothing.
  v_r := pg_temp.attempt('authenticated', v_u3, v_e2);
  PERFORM pg_temp.check(v_r LIKE 'P0002|%', 'a missing expense raises instead of succeeding silently: ' || v_r);
END $$;

-- 7. a missing id, as a user who could delete in that group ---------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_no uuid := (SELECT v FROM t_ids WHERE k='none');
  v_r  text;
BEGIN
  v_r := pg_temp.attempt('authenticated', v_u1, v_no);
  PERFORM pg_temp.check(v_r LIKE 'P0002|%', 'an unknown id raises for a legitimate user too: ' || v_r);
END $$;

-- 8. the other group's expense is untouched by all of the above -----------------------------------
DO $$
DECLARE
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_e3 uuid := (SELECT v FROM t_ids WHERE k='e3');
  v_r  text;
BEGIN
  PERFORM pg_temp.check(pg_temp.expense_exists(v_e3), 'an unrelated group''s expense is still there');
  v_r := pg_temp.attempt('authenticated', v_u3, v_e3);
  PERFORM pg_temp.check(v_r = 'ok', 'and its own owner can delete it: ' || v_r);
END $$;

ROLLBACK;
