-- [DB] Behavioural tests for create_group (#40): one transaction, or nothing.
--
-- The property worth pinning is not "the function inserts three rows" - it is that a refused member
-- leaves NO group behind. Split the body into two statements and the atomicity assertions below fail,
-- because the group row survives the refusal. That is the bug #40 describes, and it is the only reason
-- this function exists rather than two client inserts.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/create_group.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job. Needs the Supabase auth helpers and the
-- roles anon and authenticated.

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('owner',  '11111111-1111-4111-8111-111111111111'),
  ('friend', '22222222-2222-4222-8222-222222222222'),
  ('friend2','33333333-3333-4333-8333-333333333333'),
  ('stranger','44444444-4444-4444-8444-444444444444'),
  ('gone',   '55555555-5555-4555-8555-555555555555');

DELETE FROM public.activity_log WHERE group_id IN (SELECT id FROM public.groups WHERE owner_id IN (SELECT v FROM t_ids));
DELETE FROM public.group_members WHERE user_id IN (SELECT v FROM t_ids) OR group_id IN (SELECT id FROM public.groups WHERE owner_id IN (SELECT v FROM t_ids));
DELETE FROM public.groups WHERE owner_id IN (SELECT v FROM t_ids);
DELETE FROM public.friendships WHERE requester_id IN (SELECT v FROM t_ids) OR receiver_id IN (SELECT v FROM t_ids);
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids);
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids);

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='owner'),  'cg_owner@example.test',   '{"username":"cg_owner"}'),
       ((SELECT v FROM t_ids WHERE k='friend'), 'cg_friend@example.test',  '{"username":"cg_friend"}'),
       ((SELECT v FROM t_ids WHERE k='friend2'),'cg_friend2@example.test', '{"username":"cg_friend2"}'),
       ((SELECT v FROM t_ids WHERE k='stranger'),'cg_stranger@example.test','{"username":"cg_stranger"}'),
       ((SELECT v FROM t_ids WHERE k='gone'),   'cg_gone@example.test',    '{"username":"cg_gone"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='owner'),  'cg_owner',   'CG Owner'),
       ((SELECT v FROM t_ids WHERE k='friend'), 'cg_friend',  'CG Friend'),
       ((SELECT v FROM t_ids WHERE k='friend2'),'cg_friend2', 'CG Friend2'),
       ((SELECT v FROM t_ids WHERE k='stranger'),'cg_stranger','CG Stranger'),
       ((SELECT v FROM t_ids WHERE k='gone'),   'cg_gone',    'CG Gone')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.friendships (requester_id, receiver_id, status)
VALUES ((SELECT v FROM t_ids WHERE k='owner'), (SELECT v FROM t_ids WHERE k='friend'),  'accepted'),
       ((SELECT v FROM t_ids WHERE k='friend2'), (SELECT v FROM t_ids WHERE k='owner'), 'accepted');

-- the 'gone' account is deleted, and is a friend, so only guard 7 can refuse it
INSERT INTO public.friendships (requester_id, receiver_id, status)
VALUES ((SELECT v FROM t_ids WHERE k='owner'), (SELECT v FROM t_ids WHERE k='gone'), 'accepted');
UPDATE public.profiles SET deleted_at = now() WHERE id = (SELECT v FROM t_ids WHERE k='gone');

CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated, anon;

CREATE FUNCTION pg_temp.be(p_uid uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role','authenticated')::text, true);
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.be(uuid) TO authenticated, anon;

CREATE FUNCTION pg_temp.groups_of(p_owner uuid) RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', pg_temp AS $$
  SELECT count(*)::integer FROM public.groups WHERE owner_id = p_owner;
$$;

-- 1. the owner alone ------------------------------------------------------------------------------
DO $$
DECLARE
  v_prev text := current_setting('role');
  v_owner uuid := (SELECT v FROM t_ids WHERE k='owner');
  v_gid uuid;
BEGIN
  PERFORM pg_temp.be(v_owner);
  v_gid := public.create_group('Solo group', 'just me', 'egp');
  PERFORM set_config('role', v_prev, true);

  PERFORM pg_temp.check(v_gid IS NOT NULL, 'create_group returned an id');
  PERFORM pg_temp.check((SELECT count(*) FROM public.group_members WHERE group_id = v_gid) = 1,
    'exactly one membership row');
  PERFORM pg_temp.check((SELECT role::text FROM public.group_members WHERE group_id = v_gid AND user_id = v_owner) = 'owner',
    'and it is the owner role');
  PERFORM pg_temp.check((SELECT currency FROM public.groups WHERE id = v_gid) = 'EGP',
    'the currency was upper-cased');
  PERFORM pg_temp.check((SELECT count(*) FROM public.activity_log WHERE group_id = v_gid AND action = 'group_created') = 1,
    'one group_created row was written');
END $$;

-- 2. with two friends, duplicates collapsed, the caller dropped -------------------------------------
DO $$
DECLARE
  v_prev text := current_setting('role');
  v_owner uuid := (SELECT v FROM t_ids WHERE k='owner');
  v_f1 uuid := (SELECT v FROM t_ids WHERE k='friend');
  v_f2 uuid := (SELECT v FROM t_ids WHERE k='friend2');
  v_gid uuid;
BEGIN
  PERFORM pg_temp.be(v_owner);
  v_gid := public.create_group('Trio', NULL, 'USD', ARRAY[v_f1, v_f2, v_f1, v_owner]);
  PERFORM set_config('role', v_prev, true);

  PERFORM pg_temp.check((SELECT count(*) FROM public.group_members WHERE group_id = v_gid) = 3,
    'three membership rows: owner plus two distinct friends (duplicates and the caller collapsed)');
  PERFORM pg_temp.check((SELECT count(*) FROM public.group_members WHERE group_id = v_gid AND role = 'owner') = 1,
    'exactly one owner row');
  PERFORM pg_temp.check((SELECT (metadata->>'member_count')::int FROM public.activity_log WHERE group_id = v_gid AND action = 'group_created') = 3,
    'the activity row counts three members');
END $$;

-- 3. a non-friend is refused AND no group is left behind (the atomicity assertion) -------------------
DO $$
DECLARE
  v_prev text := current_setting('role');
  v_owner uuid := (SELECT v FROM t_ids WHERE k='owner');
  v_stranger uuid := (SELECT v FROM t_ids WHERE k='stranger');
  v_before integer;
  v_msg text;
BEGIN
  SELECT pg_temp.groups_of(v_owner) INTO v_before;
  PERFORM pg_temp.be(v_owner);
  BEGIN
    PERFORM public.create_group('Should not exist', NULL, 'USD', ARRAY[v_stranger]);
    v_msg := 'no error';
  EXCEPTION WHEN OTHERS THEN
    v_msg := SQLERRM;
  END;
  PERFORM set_config('role', v_prev, true);

  PERFORM pg_temp.check(v_msg = 'You can only add your friends to the group.',
    'a non-friend is refused with the shared wording (got ' || v_msg || ')');
  PERFORM pg_temp.check(pg_temp.groups_of(v_owner) = v_before,
    'and no group row was left behind (' || v_before || ' -> ' || pg_temp.groups_of(v_owner) || ')');
END $$;

-- 4. a deleted friend is refused the same way, with no group left behind -----------------------------
DO $$
DECLARE
  v_prev text := current_setting('role');
  v_owner uuid := (SELECT v FROM t_ids WHERE k='owner');
  v_gone uuid := (SELECT v FROM t_ids WHERE k='gone');
  v_before integer;
  v_state text;
BEGIN
  SELECT pg_temp.groups_of(v_owner) INTO v_before;
  PERFORM pg_temp.be(v_owner);
  BEGIN
    PERFORM public.create_group('Should not exist either', NULL, 'USD', ARRAY[v_gone]);
    v_state := 'no error';
  EXCEPTION WHEN OTHERS THEN
    v_state := SQLSTATE;
  END;
  PERFORM set_config('role', v_prev, true);

  PERFORM pg_temp.check(v_state = '23514',
    'a deleted account is refused by the deleted-account guard (got ' || v_state || ')');
  PERFORM pg_temp.check(pg_temp.groups_of(v_owner) = v_before,
    'and no group row was left behind (' || v_before || ' -> ' || pg_temp.groups_of(v_owner) || ')');
END $$;

-- 5. the input guards ------------------------------------------------------------------------------
DO $$
DECLARE
  v_prev text := current_setting('role');
  v_owner uuid := (SELECT v FROM t_ids WHERE k='owner');
  v_msg text;
  v_try text;
BEGIN
  PERFORM pg_temp.be(v_owner);

  FOREACH v_try IN ARRAY ARRAY['name','currency','cap'] LOOP
    BEGIN
      IF v_try = 'name' THEN
        PERFORM public.create_group('   ', NULL, 'USD');
      ELSIF v_try = 'currency' THEN
        PERFORM public.create_group('Currency probe', NULL, 'dollars');
      ELSE
        PERFORM public.create_group('Cap probe', NULL, 'USD',
          (SELECT array_agg(gen_random_uuid()) FROM generate_series(1,51)));
      END IF;
      v_msg := 'no error';
    EXCEPTION WHEN OTHERS THEN
      v_msg := SQLERRM;
    END;
    IF v_try = 'name' THEN
      PERFORM pg_temp.check(v_msg = 'Group name is required.', 'a blank name is refused (got ' || v_msg || ')');
    ELSIF v_try = 'currency' THEN
      PERFORM pg_temp.check(v_msg = 'Unsupported currency.', 'a bad currency is refused (got ' || v_msg || ')');
    ELSE
      PERFORM pg_temp.check(v_msg = 'Too many members.', '51 ids are refused by the cap (got ' || v_msg || ')');
    END IF;
  END LOOP;

  BEGIN
    PERFORM public.create_group(repeat('x', 81), NULL, 'USD');
    v_msg := 'no error';
  EXCEPTION WHEN OTHERS THEN
    v_msg := SQLERRM;
  END;
  PERFORM pg_temp.check(v_msg = 'Group name is too long.', 'an 81-character name is refused (got ' || v_msg || ')');

  PERFORM set_config('role', v_prev, true);
END $$;

-- 6. no session, no group --------------------------------------------------------------------------
DO $$
DECLARE
  v_msg text;
BEGIN
  PERFORM set_config('role','authenticated', true);
  PERFORM set_config('request.jwt.claims', '', true);
  BEGIN
    PERFORM public.create_group('Anon probe', NULL, 'USD');
    v_msg := 'no error';
  EXCEPTION WHEN OTHERS THEN
    v_msg := SQLERRM;
  END;
  PERFORM pg_temp.check(v_msg = 'Authentication required.', 'no session is refused (got ' || v_msg || ')');
END $$;

-- 7. it is not callable by anon --------------------------------------------------------------------
DO $$
DECLARE
  v_prev text := current_setting('role');
BEGIN
  PERFORM set_config('role','anon', true);
  BEGIN
    PERFORM public.create_group('Anon probe', NULL, 'USD');
    PERFORM pg_temp.check(false, 'anon must not be able to execute create_group');
  EXCEPTION WHEN insufficient_privilege THEN
    PERFORM set_config('role', v_prev, true);
    PERFORM pg_temp.check(true, 'anon cannot execute create_group');
  END;
  PERFORM set_config('role', v_prev, true);
END $$;

ROLLBACK;
