-- [DB] Behavioural tests for #250: a group row can only be created through `create_group`, and the
-- six policies that no grant can fire are gone.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/groups_insert_requires_rpc.sql
--
-- The property worth pinning is not "the grant is missing" - that is one line of catalogue state and
-- a later migration could re-grant it. It is that a real authenticated user, in a real transaction,
-- cannot create a group row directly, while `create_group` still works end to end. Remove the REVOKE
-- from the migration and the first behavioural check below fails with the insert succeeding.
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
  ('owner',  'a1111111-1111-4111-8111-111111111111'),
  ('friend', 'a2222222-2222-4222-8222-222222222222');

DELETE FROM public.activity_log WHERE group_id IN (SELECT id FROM public.groups WHERE owner_id IN (SELECT v FROM t_ids));
DELETE FROM public.group_members WHERE user_id IN (SELECT v FROM t_ids) OR group_id IN (SELECT id FROM public.groups WHERE owner_id IN (SELECT v FROM t_ids));
DELETE FROM public.groups WHERE owner_id IN (SELECT v FROM t_ids);
DELETE FROM public.friendships WHERE requester_id IN (SELECT v FROM t_ids) OR receiver_id IN (SELECT v FROM t_ids);
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids);
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids);

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='owner'),  'gir_owner@example.test',  '{"username":"gir_owner"}'),
       ((SELECT v FROM t_ids WHERE k='friend'), 'gir_friend@example.test', '{"username":"gir_friend"}');

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='owner'),  'gir_owner',  'GIR Owner'),
       ((SELECT v FROM t_ids WHERE k='friend'), 'gir_friend', 'GIR Friend')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.friendships (requester_id, receiver_id, status)
VALUES ((SELECT v FROM t_ids WHERE k='owner'), (SELECT v FROM t_ids WHERE k='friend'), 'accepted');

-- 1. The catalogue state -------------------------------------------------------------------------
SELECT pg_temp.check(
  NOT has_table_privilege('authenticated', 'public.groups', 'INSERT'),
  'authenticated holds no INSERT on groups');

SELECT pg_temp.check(
  has_table_privilege('authenticated', 'public.groups', 'SELECT'),
  'authenticated still holds SELECT on groups');

SELECT pg_temp.check(
  has_table_privilege('authenticated', 'public.groups', 'DELETE'),
  'authenticated still holds DELETE on groups, for the owner delete flow');

SELECT pg_temp.check(
  NOT has_table_privilege('anon', 'public.groups', 'INSERT'),
  'anon holds no INSERT on groups either');

SELECT pg_temp.check(
  NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND policyname IN ('groups_insert', 'members_update_owner_roles', 'expenses_insert_secure',
                         'friendships_insert_as_requester', 'groups_update_delete',
                         'notifications_delete_own')
  ),
  'the six unfireable policies are gone');

SELECT pg_temp.check(
  EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'create_group' AND p.prosecdef
  ),
  'create_group is still SECURITY DEFINER');

-- 2. Behaviour, as a real authenticated user ------------------------------------------------------
DO $$
DECLARE
  v_owner  uuid := (SELECT v FROM t_ids WHERE k='owner');
  v_friend uuid := (SELECT v FROM t_ids WHERE k='friend');
  v_gid    uuid;
  v_n      integer;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);

  -- The gap this migration closes: a direct group insert, which used to succeed and leave the group
  -- with no membership row at all.
  BEGIN
    INSERT INTO public.groups (name, owner_id, currency) VALUES ('direct insert', v_owner, 'EGP');
    PERFORM pg_temp.check(false, 'authenticated must not be able to INSERT a group directly');
  EXCEPTION WHEN insufficient_privilege THEN
    PERFORM pg_temp.check(true, 'authenticated cannot INSERT a group directly');
  END;

  -- The paths the app actually takes still work.
  v_gid := public.create_group('GIR group', null, 'EGP', ARRAY[v_friend]::uuid[]);
  PERFORM pg_temp.check(v_gid IS NOT NULL, 'create_group still returns a group id for authenticated');

  PERFORM set_config('role', 'postgres', true);
  SELECT count(*) INTO v_n FROM public.groups WHERE id = v_gid;
  PERFORM pg_temp.check(v_n = 1, 'create_group wrote the group row');
  SELECT count(*) INTO v_n FROM public.group_members WHERE group_id = v_gid;
  PERFORM pg_temp.check(v_n = 2, 'create_group wrote both membership rows, owner and member');

  -- 3. What the dropped policies never granted ----------------------------------------------------
  -- Each of these was refused before this migration too, because the role never held the privilege.
  -- Asserting the refusals keeps that honest: if a later migration re-grants one, these fail.
  PERFORM set_config('role', 'authenticated', true);

  BEGIN
    UPDATE public.groups SET name = 'renamed' WHERE id = v_gid;
    PERFORM pg_temp.check(false, 'authenticated must not be able to UPDATE a group directly');
  EXCEPTION WHEN insufficient_privilege THEN
    PERFORM pg_temp.check(true, 'authenticated cannot UPDATE a group directly (groups_update_delete was inert)');
  END;

  BEGIN
    UPDATE public.group_members SET left_at = now() WHERE group_id = v_gid AND user_id = v_owner;
    PERFORM pg_temp.check(false, 'authenticated must not be able to UPDATE a membership row directly');
  EXCEPTION WHEN insufficient_privilege THEN
    PERFORM pg_temp.check(true, 'authenticated cannot UPDATE a membership row directly (members_update_owner_roles was inert)');
  END;

  BEGIN
    INSERT INTO public.expenses (group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
    VALUES (v_gid, 'direct expense', 1.00, 'EGP', v_owner, 'equal', v_owner, now());
    PERFORM pg_temp.check(false, 'authenticated must not be able to INSERT an expense directly');
  EXCEPTION WHEN insufficient_privilege THEN
    PERFORM pg_temp.check(true, 'authenticated cannot INSERT an expense directly (expenses_insert_secure was inert)');
  END;

  BEGIN
    INSERT INTO public.friendships (requester_id, receiver_id, status)
    VALUES (v_owner, gen_random_uuid(), 'pending');
    PERFORM pg_temp.check(false, 'authenticated must not be able to INSERT a friendship directly');
  EXCEPTION WHEN insufficient_privilege THEN
    PERFORM pg_temp.check(true, 'authenticated cannot INSERT a friendship directly (friendships_insert_as_requester was inert)');
  END;

  PERFORM set_config('role', 'postgres', true);
END $$;

ROLLBACK;
