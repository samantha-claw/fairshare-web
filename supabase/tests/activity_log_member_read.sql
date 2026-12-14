-- [DB] Behavioural tests for #265's read path: a group member can read the group's activity log, and only
-- their own group's.
--
-- The policy that narrows this (`activity_log_select_members`, `FOR SELECT TO authenticated USING
-- was_member_of(group_id, auth.uid()))` has existed since `20261212190000` and never fired, because
-- `authenticated` held no privilege on the table. Before `20261212330000` the member read below returns
-- zero rows, which is how these assertions were proved able to bite.
--
-- Every read runs as a real role with a real JWT claim. The file runs inside one transaction and rolls
-- back.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/activity_log_member_read.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job.

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', '11111111-1111-1111-1111-111111111111'),  -- member of g1
  ('u2', '22222222-2222-2222-2222-222222222222'),  -- owner of g1, member of g2? no: member of g2 only
  ('u3', '33333333-3333-3333-3333-333333333333'),  -- former member of g1
  ('g1', '44444444-4444-4444-4444-444444444444'),
  ('g2', '55555555-5555-5555-5555-555555555555');

DELETE FROM public.activity_log WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2'));
DELETE FROM public.group_members WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2'));
DELETE FROM public.groups WHERE id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2'));
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'a1@example.test', '{"username":"alog_u1"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'a2@example.test', '{"username":"alog_u2"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'a3@example.test', '{"username":"alog_u3"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'alog_u1', 'A1'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'alog_u2', 'A2'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'alog_u3', 'A3')
ON CONFLICT (id) DO UPDATE SET deleted_at = NULL;

INSERT INTO public.groups (id, name, owner_id, currency, invite_token)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Activity group one', (SELECT v FROM t_ids WHERE k='u1'),
        'EGP', gen_random_uuid()),
       ((SELECT v FROM t_ids WHERE k='g2'), 'Activity group two', (SELECT v FROM t_ids WHERE k='u2'),
        'EGP', gen_random_uuid());

-- u1 and u3 are members of g1; u3 has left. u2 is in g2 only.
INSERT INTO public.group_members (group_id, user_id, role, joined_at, left_at)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner',
        now() - interval '30 days', NULL),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u3'), 'member',
        now() - interval '30 days', now() - interval '5 days'),
       ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u2'), 'owner',
        now() - interval '30 days', NULL);

-- One row in each group, written as the migration role so no trigger or grant is involved.
INSERT INTO public.activity_log (group_id, user_id, action, metadata)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'group_created',
        '{"probe":"g1"}'::jsonb),
       ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u2'), 'group_created',
        '{"probe":"g2"}'::jsonb);

-- The platform grants `authenticated` USAGE on the `auth` schema, and the policy expression calls
-- `auth.uid()`, so the read only works if that grant exists. Measured on the Dev Copy: usage=true,
-- exec_uid=true. The local harness does not model the schema grant (usage=false), so this fixture adds
-- it for the duration of the transaction. It is a fixture, not part of the fix: the migration does not
-- touch schema privileges.
GRANT USAGE ON SCHEMA auth TO authenticated;

CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

-- Counts the rows this file wrote (identified by their probe marker) that the given user can see.
CREATE FUNCTION pg_temp.visible(p_uid uuid, p_group uuid) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE
  v_prev  text := current_setting('role');
  v_count int;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  IF p_uid IS NULL THEN
    PERFORM set_config('request.jwt.claims', '{}', true);
  ELSE
    PERFORM set_config('request.jwt.claims',
      json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  END IF;
  BEGIN
    SELECT count(*) INTO v_count
      FROM public.activity_log a
     WHERE a.group_id = p_group
       AND a.metadata->>'probe' IS NOT NULL;
  EXCEPTION WHEN insufficient_privilege THEN
    -- Without the grant the read does not return zero rows, it is refused outright. Report that as -1 so
    -- the assertion below fails with its own sentence rather than a raw permission error.
    v_count := -1;
  END;
  PERFORM set_config('role', v_prev, true);
  RETURN v_count;
END $$;

-- 1. the grant -------------------------------------------------------------------------------------
DO $$
BEGIN
  PERFORM pg_temp.check(
    has_table_privilege('authenticated', 'public.activity_log', 'SELECT'),
    'authenticated holds SELECT on activity_log');
  PERFORM pg_temp.check(
    NOT has_table_privilege('anon', 'public.activity_log', 'SELECT'),
    'anon holds no SELECT on activity_log');
  PERFORM pg_temp.check(
    NOT has_table_privilege('authenticated', 'public.activity_log', 'INSERT')
    AND NOT has_table_privilege('authenticated', 'public.activity_log', 'UPDATE')
    AND NOT has_table_privilege('authenticated', 'public.activity_log', 'DELETE'),
    'the client still cannot write activity_log: every row is written by a definer function');
END $$;

-- 2. a member reads their own group, and only their own -------------------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_g2 uuid := (SELECT v FROM t_ids WHERE k='g2');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
BEGIN
  PERFORM pg_temp.check(pg_temp.visible(v_u1, v_g1) = 1,
    'a member reads their own group''s activity row');
  PERFORM pg_temp.check(pg_temp.visible(v_u1, v_g2) = 0,
    'a member of one group cannot read another group''s rows');
  PERFORM pg_temp.check(pg_temp.visible(v_u2, v_g2) = 1,
    'the other group''s member reads their own');
END $$;

-- 3. a former member still reads the group's rows --------------------------------------------------
-- `was_member_of` is a was-member test by design (#90): a departed member keeps the record of a ledger
-- their money is in.
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
BEGIN
  PERFORM pg_temp.check(pg_temp.visible(v_u3, v_g1) = 1,
    'a former member still reads the group''s activity rows');
END $$;

-- 4. anon reads nothing ----------------------------------------------------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
BEGIN
  PERFORM pg_temp.check(pg_temp.visible(NULL, v_g1) = 0,
    'an unauthenticated caller reads no activity rows');
END $$;

ROLLBACK;
