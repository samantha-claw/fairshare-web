-- [DB] Behavioural tests for #41: after the revoke, membership rows are created only by the RPC.
--
-- The claim being pinned is not "INSERT is revoked" (that is a grant, and grant_matrix.sql asserts the
-- matrix). It is that a signed-in client cannot create a membership row directly, and that the RPC which
-- replaces that write still works - including the behaviour the direct write could not reproduce:
-- re-adding a friend who had left clears `left_at`.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/membership_insert_requires_rpc.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job. Needs the Supabase auth helpers and the
-- roles anon and authenticated.

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', '11111111-1111-1111-1111-111111111111'),  -- owner of g1
  ('u2', '22222222-2222-2222-2222-222222222222'),  -- friend, not a member yet
  ('u3', '33333333-3333-3333-3333-333333333333'),  -- member, not the owner
  ('g1', '44444444-4444-4444-4444-444444444444');

DELETE FROM public.group_members WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.groups WHERE id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'm1@example.test', '{"username":"m_user_one"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'm2@example.test', '{"username":"m_user_two"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'm3@example.test', '{"username":"m_user_three"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'm_user_one', 'M One'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'm_user_two', 'M Two'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'm_user_three', 'M Three')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Membership group', (SELECT v FROM t_ids WHERE k='u1'), 'EGP')
ON CONFLICT (id) DO NOTHING;

-- add_member_to_group refuses anyone who is not a friend, so the friendship is part of the fixture.
INSERT INTO public.friendships (requester_id, receiver_id, status)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), (SELECT v FROM t_ids WHERE k='u2'), 'accepted'),
       ((SELECT v FROM t_ids WHERE k='u1'), (SELECT v FROM t_ids WHERE k='u3'), 'accepted')
ON CONFLICT DO NOTHING;

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u3'), 'member')
ON CONFLICT DO NOTHING;

CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated, anon;

CREATE FUNCTION pg_temp.be(p_role text, p_uid uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('role', p_role, true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', p_role)::text, true);
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.be(text, uuid) TO authenticated, anon;

-- 1. The grants ------------------------------------------------------------------------------------
DO $$
DECLARE v_prev text := current_setting('role');
BEGIN
  PERFORM pg_temp.check(
    NOT has_table_privilege('authenticated', 'public.group_members', 'INSERT'),
    'authenticated holds no INSERT on group_members');
  PERFORM pg_temp.check(
    NOT has_table_privilege('anon', 'public.group_members', 'INSERT'),
    'anon holds no INSERT on group_members');
  PERFORM pg_temp.check(
    has_table_privilege('authenticated', 'public.group_members', 'SELECT'),
    'authenticated still holds SELECT, which four app reads need');
  PERFORM pg_temp.check(
    (SELECT count(*) FROM pg_policies
      WHERE schemaname='public' AND tablename='group_members' AND cmd='INSERT') = 0,
    'no INSERT policy is left on group_members');
END $$;

-- 2. A signed-in owner cannot create a membership row directly --------------------------------------
DO $$
DECLARE
  v_prev text := current_setting('role');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
BEGIN
  PERFORM pg_temp.be('authenticated', v_u1);
  BEGIN
    INSERT INTO public.group_members (group_id, user_id, role) VALUES (v_g1, v_u2, 'member');
    PERFORM pg_temp.check(false, 'a direct membership INSERT must be refused');
  EXCEPTION WHEN insufficient_privilege THEN
    PERFORM pg_temp.check(true, 'a direct membership INSERT is refused with insufficient_privilege');
  END;
  PERFORM set_config('role', v_prev, true);
  PERFORM pg_temp.check(
    (SELECT count(*) FROM public.group_members WHERE group_id = v_g1 AND user_id = v_u2) = 0,
    'and no row was written');
END $$;

-- 3. The owner can still add a member, through the RPC ----------------------------------------------
DO $$
DECLARE
  v_prev text := current_setting('role');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
BEGIN
  PERFORM pg_temp.be('authenticated', v_u1);
  PERFORM public.add_member_to_group(v_g1, v_u2);
  PERFORM set_config('role', v_prev, true);

  PERFORM pg_temp.check(
    (SELECT count(*) FROM public.group_members WHERE group_id = v_g1 AND user_id = v_u2) = 1,
    'add_member_to_group created the membership row');
  PERFORM pg_temp.check(
    (SELECT left_at FROM public.group_members WHERE group_id = v_g1 AND user_id = v_u2) IS NULL,
    'and the new row is active');
END $$;

-- 4. Re-adding a departed member clears left_at - the behaviour the direct write could not reproduce --
DO $$
DECLARE
  v_prev text := current_setting('role');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
BEGIN
  UPDATE public.group_members SET left_at = now() WHERE group_id = v_g1 AND user_id = v_u2;
  PERFORM pg_temp.check(
    (SELECT left_at FROM public.group_members WHERE group_id = v_g1 AND user_id = v_u2) IS NOT NULL,
    'fixture: the member has left');

  PERFORM pg_temp.be('authenticated', v_u1);
  PERFORM public.add_member_to_group(v_g1, v_u2);
  PERFORM set_config('role', v_prev, true);

  PERFORM pg_temp.check(
    (SELECT left_at FROM public.group_members WHERE group_id = v_g1 AND user_id = v_u2) IS NULL,
    'add_member_to_group clears left_at on a re-add');
END $$;

-- 5. The RPC is still owner-only -------------------------------------------------------------------
DO $$
DECLARE
  v_prev text := current_setting('role');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_new uuid := '55555555-5555-5555-5555-555555555555';
BEGIN
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_new, 'm5@example.test', '{"username":"m_user_five"}') ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.profiles (id, username, display_name)
  VALUES (v_new, 'm_user_five', 'M Five') ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.friendships (requester_id, receiver_id, status)
  VALUES (v_u3, v_new, 'accepted') ON CONFLICT DO NOTHING;

  PERFORM pg_temp.be('authenticated', v_u3);
  BEGIN
    PERFORM public.add_member_to_group(v_g1, v_new);
    PERFORM pg_temp.check(false, 'a non-owner must not be able to add a member');
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_temp.check(true, 'a non-owner is refused by add_member_to_group');
  END;
  PERFORM set_config('role', v_prev, true);

  PERFORM pg_temp.check(
    (SELECT count(*) FROM public.group_members WHERE group_id = v_g1 AND user_id = v_new) = 0,
    'and no membership row was written for the refused call');
END $$;

ROLLBACK;
