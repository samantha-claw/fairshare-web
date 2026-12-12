-- [DB] Behavioural tests for remove_member_from_group after #11.
--
-- Every assertion runs as a real role with a real JWT claim, in both directions: the callers the app
-- actually is must be able to remove, and the callers the guard exists to stop must be refused with
-- the member row still there. The whole file runs inside one transaction and rolls back, so it leaves
-- nothing behind.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/remove_member_from_group.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job.
--
-- It needs the Supabase auth helpers (auth.uid() reading request.jwt.claims), the roles anon,
-- authenticated and service_role, and EXECUTE for authenticated on public.remove_member_from_group,
-- which #13 grants. It is not runnable against Dev until the migrations are applied there.

\set ON_ERROR_STOP on
BEGIN;

-- Fixtures ----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', '11111111-1111-1111-1111-111111111111'),  -- owner of g1
  ('u2', '22222222-2222-2222-2222-222222222222'),  -- member of g1, leaves by themselves
  ('u3', '33333333-3333-3333-3333-333333333333'),  -- in no group with g1
  ('u4', '44444444-4444-4444-4444-444444444444'),  -- member of g1, removed by the owner
  ('g1', '55555555-5555-5555-5555-555555555555');

-- Start from a clean slate: the ids are fixed, so a previous run (or a rolled-back one) may have left
-- rows behind in a state this file does not expect.
DELETE FROM public.group_members WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.groups WHERE id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3','u4'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3','u4'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'u1@example.test', '{"username":"user_one"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'u2@example.test', '{"username":"user_two"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'u3@example.test', '{"username":"user_three"}'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'u4@example.test', '{"username":"user_four"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'user_one', 'User One'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'user_two', 'User Two'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'user_three', 'User Three'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'user_four', 'User Four')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.groups (id, name, owner_id, currency, invite_token)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Group one', (SELECT v FROM t_ids WHERE k='u1'), 'EGP', gen_random_uuid())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u4'), 'member')
ON CONFLICT DO NOTHING;

-- Helpers -----------------------------------------------------------------------------------------
-- Calls remove_member_from_group as the given role and user, and returns "SQLSTATE|message", or "ok"
-- when the call went through. A NULL uid means a caller with no JWT, which is the case #11 is about.
CREATE FUNCTION pg_temp.attempt(p_role text, p_uid uuid, p_group uuid, p_target uuid) RETURNS text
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
    PERFORM public.remove_member_from_group(p_group, p_target);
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

-- Reads the membership table as the migration role, so the assertion does not depend on table grants
-- that #14 has not restored yet.
-- Active membership: since #90's soft leave the row survives a removal, so "row exists" no longer
-- answers "is a member".
CREATE FUNCTION pg_temp.is_member(p_group uuid, p_user uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = p_group AND user_id = p_user AND left_at IS NULL
  );
$$;
GRANT EXECUTE ON FUNCTION pg_temp.is_member(uuid, uuid) TO authenticated, anon;

CREATE FUNCTION pg_temp.was_member(p_group uuid, p_user uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.group_members WHERE group_id = p_group AND user_id = p_user);
$$;
GRANT EXECUTE ON FUNCTION pg_temp.was_member(uuid, uuid) TO authenticated, anon;

-- 1. anon: refused before it ever reaches the function -------------------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u4 uuid := (SELECT v FROM t_ids WHERE k='u4');
  v_r  text;
BEGIN
  PERFORM pg_temp.check(
    NOT has_function_privilege('anon', 'public.remove_member_from_group(uuid, uuid)', 'EXECUTE'),
    'anon holds no EXECUTE on remove_member_from_group (#13)');

  v_r := pg_temp.attempt('anon', NULL, v_g1, v_u4);
  PERFORM pg_temp.check(
    v_r LIKE '42501|permission denied%',
    'an anon caller is refused at the grant layer: ' || v_r);

  PERFORM pg_temp.check(
    pg_temp.is_member(v_g1, v_u4),
    'the member is still in the group after an anon removal attempt');
END $$;

-- 2. the guard itself: a caller with no JWT, on a role that does hold EXECUTE ---------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u4 uuid := (SELECT v FROM t_ids WHERE k='u4');
  v_r  text;
BEGIN
  v_r := pg_temp.attempt('authenticated', NULL, v_g1, v_u4);
  PERFORM pg_temp.check(
    v_r = '42501|Not authenticated',
    'a caller with no JWT is refused by the function itself, not by a grant: ' || v_r);

  PERFORM pg_temp.check(
    pg_temp.is_member(v_g1, v_u4),
    'the member survives a NULL-caller removal');
END $$;

-- 3. a signed-in user in no group with this one ---------------------------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_u4 uuid := (SELECT v FROM t_ids WHERE k='u4');
  v_r  text;
BEGIN
  v_r := pg_temp.attempt('authenticated', v_u3, v_g1, v_u4);
  PERFORM pg_temp.check(
    v_r LIKE '42501|%' AND v_r NOT LIKE '%Not authenticated%',
    'an outsider is refused by the authorization check: ' || v_r);

  PERFORM pg_temp.check(
    pg_temp.is_member(v_g1, v_u4),
    'the member survives an outsider removal');
END $$;

-- 4. a plain member cannot remove another member --------------------------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_u4 uuid := (SELECT v FROM t_ids WHERE k='u4');
  v_r  text;
BEGIN
  v_r := pg_temp.attempt('authenticated', v_u2, v_g1, v_u4);
  PERFORM pg_temp.check(
    v_r LIKE '42501|%' AND v_r NOT LIKE '%Not authenticated%',
    'a member who is not the owner cannot remove someone else: ' || v_r);

  PERFORM pg_temp.check(
    pg_temp.is_member(v_g1, v_u4),
    'the member survives a peer removal');
END $$;

-- 5. NULL arguments are rejected, not silently reported as success --------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_r  text;
BEGIN
  v_r := pg_temp.attempt('authenticated', v_u1, v_g1, NULL);
  PERFORM pg_temp.check(v_r LIKE '22004|%', 'a NULL target is rejected: ' || v_r);

  v_r := pg_temp.attempt('authenticated', v_u1, NULL, v_u1);
  PERFORM pg_temp.check(v_r LIKE '22004|%', 'a NULL group is rejected: ' || v_r);
END $$;

-- 6. the owner can still remove a member ----------------------------------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u4 uuid := (SELECT v FROM t_ids WHERE k='u4');
  v_r  text;
BEGIN
  v_r := pg_temp.attempt('authenticated', v_u1, v_g1, v_u4);
  PERFORM pg_temp.check(v_r = 'ok', 'the owner removes a member: ' || v_r);
  PERFORM pg_temp.check(NOT pg_temp.is_member(v_g1, v_u4), 'and they are no longer an active member');
  PERFORM pg_temp.check(pg_temp.was_member(v_g1, v_u4),
    'while the row stays behind with left_at set, so their debt cannot vanish (#90)');
END $$;

-- 7. the owner still cannot leave ------------------------------------------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_r  text;
BEGIN
  v_r := pg_temp.attempt('authenticated', v_u1, v_g1, v_u1);
  PERFORM pg_temp.check(
    v_r LIKE '42501|%' AND v_r NOT LIKE '%Not authenticated%',
    'the owner cannot remove themselves: ' || v_r);

  PERFORM pg_temp.check(pg_temp.is_member(v_g1, v_u1), 'the owner is still a member');
END $$;

-- 8. a member can still leave by themselves -------------------------------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_r  text;
BEGIN
  v_r := pg_temp.attempt('authenticated', v_u2, v_g1, v_u2);
  PERFORM pg_temp.check(v_r = 'ok', 'a member leaves the group by themselves: ' || v_r);
  PERFORM pg_temp.check(NOT pg_temp.is_member(v_g1, v_u2), 'they are no longer an active member');
  PERFORM pg_temp.check(pg_temp.was_member(v_g1, v_u2), 'and the row stays behind with left_at set');
  PERFORM pg_temp.check(pg_temp.is_member(v_g1, v_u1), 'the group still has its owner');
END $$;

ROLLBACK;
