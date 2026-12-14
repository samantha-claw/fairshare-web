-- [DB] Behavioural tests for the policies changed in #17.
--
-- Every assertion runs as a real role with a real JWT claim, in both directions: the action the app
-- performs must succeed, and the action the policy is there to stop must be refused. The whole file
-- runs inside one transaction and rolls back, so it leaves nothing behind.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/rls_write_policies.sql
--
-- CI runs this on every PR, in the Migrations job, against the throwaway database it has just
-- migrated.
--
-- It needs the Supabase auth helpers (auth.uid() reading request.jwt.claims), the roles anon,
-- authenticated and service_role, and SELECT/INSERT/UPDATE/DELETE for `authenticated` on the tables
-- it writes. That last part is what #14 establishes. It is NOT runnable against Dev today: Dev gives
-- `authenticated` only TRUNCATE, REFERENCES, TRIGGER and MAINTAIN on these tables (see #14), so the
-- "allowed" assertions would fail with "permission denied for table" instead of testing a policy.
-- Run it against the local stack until #14 lands.

\set ON_ERROR_STOP on
BEGIN;

-- Fixtures ----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', '11111111-1111-1111-1111-111111111111'),
  ('u2', '22222222-2222-2222-2222-222222222222'),
  ('u3', '33333333-3333-3333-3333-333333333333'),
  ('g',  '44444444-4444-4444-4444-444444444444'),
  ('e',  '55555555-5555-5555-5555-555555555555'),
  ('s',  '66666666-6666-6666-6666-666666666666'),
  ('tok','77777777-7777-7777-7777-777777777777');

-- The assertions read these ids while running as other roles.
GRANT SELECT ON t_ids TO authenticated;

-- Start from a clean slate: the ids are fixed, so a previous run (or a rolled-back one) may have
-- left rows behind in a state this file does not expect.
DELETE FROM public.expense_splits WHERE expense_id IN (SELECT v FROM t_ids WHERE k = 'e');
DELETE FROM public.expenses WHERE id IN (SELECT v FROM t_ids WHERE k = 'e');
DELETE FROM public.settlements WHERE id IN (SELECT v FROM t_ids WHERE k = 's');
DELETE FROM public.group_members WHERE group_id IN (SELECT v FROM t_ids WHERE k = 'g');
DELETE FROM public.groups WHERE id IN (SELECT v FROM t_ids WHERE k = 'g');
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids);
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids);

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'u1@example.test', '{"username":"user_one"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'u2@example.test', '{"username":"user_two"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'u3@example.test', '{"username":"user_three"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name, is_public)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'user_one', 'User One', false),
       ((SELECT v FROM t_ids WHERE k='u2'), 'user_two', 'User Two', false),
       ((SELECT v FROM t_ids WHERE k='u3'), 'user_three', 'User Three', false)
-- on_auth_user_created (#96) has already created these rows from the auth.users insert above, so the
-- conflict branch has to set the columns this file asserts on, not just is_public.
ON CONFLICT (id) DO UPDATE SET is_public = EXCLUDED.is_public,
                               username = EXCLUDED.username,
                               display_name = EXCLUDED.display_name;

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='g'), 'Test group', (SELECT v FROM t_ids WHERE k='u1'), 'EGP')
ON CONFLICT (id) DO NOTHING;

-- #34: the invite preview accepts only a live row in public.group_invites now, so the invite this file
-- presents is minted here with the token it holds.
INSERT INTO public.group_invites (group_id, token_hash, created_by, expires_at)
VALUES ((SELECT v FROM t_ids WHERE k='g'),
        sha256(convert_to((SELECT v FROM t_ids WHERE k='tok')::text, 'utf8')),
        (SELECT v FROM t_ids WHERE k='u1'), now() + interval '7 days');

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g'), (SELECT v FROM t_ids WHERE k='u2'), 'member')
ON CONFLICT DO NOTHING;

INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
VALUES ((SELECT v FROM t_ids WHERE k='e'), (SELECT v FROM t_ids WHERE k='g'), 'Dinner', 100.00, 'EGP',
        (SELECT v FROM t_ids WHERE k='u1'), 'equal', (SELECT v FROM t_ids WHERE k='u1'), current_date)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, status, created_by, settled_at)
VALUES ((SELECT v FROM t_ids WHERE k='s'), (SELECT v FROM t_ids WHERE k='g'),
        (SELECT v FROM t_ids WHERE k='u1'), (SELECT v FROM t_ids WHERE k='u2'), 10.00, 'pending',
        (SELECT v FROM t_ids WHERE k='u1'), now())
ON CONFLICT (id) DO NOTHING;

-- Helpers -----------------------------------------------------------------------------------------
-- Runs a statement as the given user and returns the number of rows it affected. -1 means the
-- statement was refused outright (INSERT raises), 0 means it ran but no row was reachable, which is
-- how RLS refuses UPDATE and DELETE.
CREATE FUNCTION pg_temp.as_user(uid uuid, stmt text) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  n integer;
  v_prev_role text := current_setting('role');
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  BEGIN
    EXECUTE stmt;
    GET DIAGNOSTICS n = ROW_COUNT;
  EXCEPTION WHEN insufficient_privilege OR check_violation THEN
    n := -1;
  END;
  PERFORM set_config('role', v_prev_role, true);
  RETURN n;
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
-- need their own grant for the role that calls them.
GRANT EXECUTE ON FUNCTION pg_temp.as_user(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated;

-- 1. profiles: the blanket read is gone ------------------------------------------------------------
DO $$
DECLARE
  u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  n integer;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);

  -- u2 is a member of this group and u3 is not, so since #95 the two assertions below are the two
  -- halves of the same rule: co-membership opens the row, and nothing else does.
  SELECT count(*) INTO n FROM public.profiles WHERE id = u3;
  PERFORM pg_temp.check(n = 0, 'a private profile of a user with no group in common is not readable');

  SELECT count(*) INTO n FROM public.profiles WHERE id = u2;
  PERFORM pg_temp.check(n = 1, 'a private profile of a co-member is readable (#95)');

  SELECT count(*) INTO n FROM public.profiles WHERE id = u1;
  PERFORM pg_temp.check(n = 1, 'own profile is readable');
END $$;

-- 2. activity_log: no client INSERT survives -----------------------------------------------------
-- #17 whitelisted the two actions the client used to write. #28 moved both of those writes into
-- create_settlement and cancel_settlement and dropped the policy altogether, so the whitelist is gone
-- rather than narrowed. What is asserted here is the end state: the client cannot write this table at
-- all. The RPC side is covered in leave_and_settlement.sql.
DO $$
DECLARE
  u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  g  uuid := (SELECT v FROM t_ids WHERE k='g');
BEGIN
  PERFORM pg_temp.check(
    pg_temp.as_user(u1, format($q$INSERT INTO public.activity_log (group_id, user_id, action, metadata)
                                   VALUES (%L, %L, 'settlement_initiated', '{"type":"settlement"}'::jsonb)$q$, g, u1)) = -1,
    'a member cannot log settlement_initiated from the client any more (#28)');

  PERFORM pg_temp.check(
    pg_temp.as_user(u1, format($q$INSERT INTO public.activity_log (group_id, user_id, action, metadata)
                                   VALUES (%L, %L, 'expense_added', '{}'::jsonb)$q$, g, u1)) = -1,
    'a member cannot log an action the triggers own');

  PERFORM pg_temp.check(
    pg_temp.as_user(u3, format($q$INSERT INTO public.activity_log (group_id, user_id, action, metadata)
                                   VALUES (%L, %L, 'settlement_initiated', '{}'::jsonb)$q$, g, u3)) = -1,
    'a non-member cannot log into the group');
END $$;

-- 3. settlements: no client INSERT, nobody updates the table ---------------------------------------
-- #17 narrowed the INSERT policy; #28 removed it, because create_settlement now decides the sender,
-- the status and the amount server-side. Asserted here as the end state.
DO $$
DECLARE
  u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  g  uuid := (SELECT v FROM t_ids WHERE k='g');
  s  uuid := (SELECT v FROM t_ids WHERE k='s');
BEGIN
  PERFORM pg_temp.check(
    pg_temp.as_user(u1, format($q$INSERT INTO public.settlements (group_id, from_user, to_user, amount, status, created_by, settled_at)
                                   VALUES (%L, %L, %L, 5.00, 'pending', %L, now())$q$, g, u1, u2, u1)) = -1,
    'a member cannot create a settlement from the client any more (#28)');

  PERFORM pg_temp.check(
    pg_temp.as_user(u2, format($q$UPDATE public.settlements SET amount = 1.00 WHERE id = %L$q$, s)) <= 0,
    'the recipient cannot rewrite the amount of a pending settlement');

  PERFORM pg_temp.check(
    pg_temp.as_user(u2, format($q$UPDATE public.settlements SET status = 'completed' WHERE id = %L$q$, s)) <= 0,
    'the recipient cannot complete a settlement directly');

  -- #28 dropped settlement_sender_cancel too, so cancelling goes through cancel_settlement and the
  -- audit row cannot be skipped. A client DELETE now removes nothing, which is what is asserted here.
  PERFORM pg_temp.check(
    pg_temp.as_user(u1, format($q$DELETE FROM public.settlements WHERE id = %L AND from_user = %L AND status = 'pending'$q$, s, u1)) <= 0,
    'the sender cannot cancel from the client any more, only through cancel_settlement (#28)');
END $$;

-- 4. expense_splits: no client INSERT -------------------------------------------------------------
DO $$
DECLARE
  u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  e  uuid := (SELECT v FROM t_ids WHERE k='e');
  g  uuid := (SELECT v FROM t_ids WHERE k='g');
BEGIN
  PERFORM pg_temp.check(
    pg_temp.as_user(u1, format($q$INSERT INTO public.expense_splits (expense_id, user_id, amount)
                                   VALUES (%L, %L, 1.00)$q$, e, u1)) = -1,
    'a member cannot insert a split directly');

  PERFORM pg_temp.check(
    pg_temp.as_user(u1, format($q$SELECT 1 FROM public.expense_splits WHERE expense_id = %L$q$, e)) >= 0,
    'a member can still read the splits of their group');
END $$;

-- 5. the invite preview carries the owner's name --------------------------------------------------
DO $$
DECLARE
  u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  g  uuid := (SELECT v FROM t_ids WHERE k='g');
  tok uuid := (SELECT v FROM t_ids WHERE k='tok');
  n integer;
  nm text;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u3, 'role', 'authenticated')::text, true);

  SELECT count(*), max(owner_display_name) INTO n, nm
  FROM public.get_group_preview_with_token(g, tok);
  PERFORM pg_temp.check(n = 1, 'a non-member can preview a group with a valid token');
  PERFORM pg_temp.check(nm = 'User One', 'the preview names the group owner');
END $$;

ROLLBACK;
