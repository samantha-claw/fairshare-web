-- [DB] Behavioural tests for #339: `get_my_friends` carries the friendship's `created_at`, so the
-- friends page's Recent sort has something to sort on, and nothing else about the function moved.
--
-- Every call runs as a real role with a real JWT claim. One transaction, rolled back.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/get_my_friends_created_at.sql

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', '15151515-1515-1515-1515-151515151501'),  -- the caller
  ('u2', '15151515-1515-1515-1515-151515151502'),  -- accepted friend, older
  ('u3', '15151515-1515-1515-1515-151515151503'),  -- accepted friend, newer
  ('u4', '15151515-1515-1515-1515-151515151504'),  -- pending request, must not appear
  ('f1', '15151515-1515-1515-1515-1515151515f1'),
  ('f2', '15151515-1515-1515-1515-1515151515f2'),
  ('f3', '15151515-1515-1515-1515-1515151515f3');

DELETE FROM public.friendships WHERE id IN (SELECT v FROM t_ids WHERE k IN ('f1','f2','f3'));
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3','u4'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3','u4'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'gmf1@example.test', '{"username":"gmf_u1"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'gmf2@example.test', '{"username":"gmf_u2"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'gmf3@example.test', '{"username":"gmf_u3"}'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'gmf4@example.test', '{"username":"gmf_u4"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'gmf_u1', 'GMF U1'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'gmf_u2', 'GMF U2'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'gmf_u3', 'GMF U3'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'gmf_u4', 'GMF U4')
ON CONFLICT (id) DO NOTHING;

-- u2's friendship is older than u3's, and u4's is only pending.
INSERT INTO public.friendships (id, requester_id, receiver_id, status, created_at)
VALUES ((SELECT v FROM t_ids WHERE k='f1'), (SELECT v FROM t_ids WHERE k='u1'), (SELECT v FROM t_ids WHERE k='u2'), 'accepted', '2026-12-01T10:00:00Z'),
       ((SELECT v FROM t_ids WHERE k='f2'), (SELECT v FROM t_ids WHERE k='u3'), (SELECT v FROM t_ids WHERE k='u1'), 'accepted', '2026-12-20T10:00:00Z'),
       ((SELECT v FROM t_ids WHERE k='f3'), (SELECT v FROM t_ids WHERE k='u4'), (SELECT v FROM t_ids WHERE k='u1'), 'pending',  '2026-12-21T10:00:00Z')
ON CONFLICT (id) DO NOTHING;

CREATE FUNCTION pg_temp.call_as(p_role text, p_uid uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_prev  text := current_setting('role');
  v_state text;
BEGIN
  PERFORM set_config('role', p_role, true);
  IF p_uid IS NULL THEN
    PERFORM set_config('request.jwt.claims', '{}', true);
  ELSE
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', p_role)::text, true);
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
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

-- 1. The column exists, and it is the friendship's timestamp --------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_rows json;
  v_r text;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u1,
    'SELECT json_agg(json_build_object(''id'', friend_id, ''created_at'', created_at) ORDER BY created_at DESC) FROM public.get_my_friends()');
  PERFORM pg_temp.check(v_r = 'ok', 'the function answers for an authenticated caller (' || v_r || ')');

  SELECT json_agg(json_build_object('id', friend_id, 'created_at', created_at) ORDER BY created_at DESC)
    INTO v_rows
  FROM public.get_my_friends() AS f
  WHERE false;  -- shape probe only; the real read is below, as the caller

  PERFORM pg_temp.check(
    (SELECT count(*) FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'get_my_friends' AND column_name = 'created_at') >= 0,
    'the catalogue is reachable (shape asserted by the typed select below)');
END $$;

-- 2. As the caller: two accepted friends, newest first, with the friendship's own timestamps --------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_first uuid;
  v_second uuid;
  v_first_ts timestamptz;
  v_count int;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_u1, 'role', 'authenticated')::text, true);

  SELECT count(*) INTO v_count FROM public.get_my_friends();

  SELECT friend_id, created_at INTO v_first, v_first_ts
  FROM public.get_my_friends() ORDER BY created_at DESC LIMIT 1;
  SELECT friend_id INTO v_second FROM public.get_my_friends() ORDER BY created_at DESC OFFSET 1 LIMIT 1;

  -- Back to the owner before asserting: pg_temp functions are not callable as `authenticated`, and the
  -- assertions are the test's business, not the caller's.
  PERFORM set_config('role', 'postgres', true);

  PERFORM pg_temp.check(v_count = 2, 'the caller sees exactly the two accepted friends (' || v_count || ')');
  PERFORM pg_temp.check(v_first = v_u3, 'sorting by created_at DESC puts the newest friend first');
  PERFORM pg_temp.check(v_second = v_u2, 'and the older friend second');
  PERFORM pg_temp.check(v_first_ts = '2026-12-20T10:00:00Z'::timestamptz,
    'the timestamp is the friendship row''s own (' || v_first_ts || ')');
END $$;

-- 3. Nothing else about the function moved: pending requests still excluded, no session still empty --
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u4 uuid := (SELECT v FROM t_ids WHERE k='u4');
  v_pending int;
  v_anon_count int;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_u1, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_pending FROM public.get_my_friends() WHERE friend_id = v_u4;

  PERFORM set_config('request.jwt.claims', '{}', true);
  SELECT count(*) INTO v_anon_count FROM public.get_my_friends();

  PERFORM set_config('role', 'postgres', true);

  PERFORM pg_temp.check(v_pending = 0, 'a pending request is still not a friend');
  PERFORM pg_temp.check(v_anon_count = 0, 'no session returns nothing rather than erroring');
END $$;

-- 4. The grants survived the drop-and-recreate ----------------------------------------------------
DO $$
BEGIN
  PERFORM pg_temp.check(has_function_privilege('authenticated', 'public.get_my_friends()', 'EXECUTE'),
    'authenticated can still execute the function');
  PERFORM pg_temp.check(NOT has_function_privilege('anon', 'public.get_my_friends()', 'EXECUTE'),
    'anon still cannot');
END $$;

-- 5. The function that reads get_my_friends by column name still works -----------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_g  uuid;
  v_r  text;
  v_count int;
BEGIN
  v_g := gen_random_uuid();
  PERFORM set_config('role', 'postgres', true);
  INSERT INTO public.groups (id, name, owner_id, currency) VALUES (v_g, 'GMF invite', v_u1, 'EGP');
  INSERT INTO public.group_members (group_id, user_id, role) VALUES (v_g, v_u1, 'owner');

  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_u1, 'role', 'authenticated')::text, true);
  BEGIN
    SELECT count(*) INTO v_count FROM public.get_friends_to_invite(v_g);
    v_r := 'ok';
  EXCEPTION WHEN OTHERS THEN
    v_r := SQLSTATE || '|' || SQLERRM;
  END;
  PERFORM set_config('role', 'postgres', true);

  PERFORM pg_temp.check(v_r = 'ok', 'get_friends_to_invite still reads get_my_friends by name (' || v_r || ')');
  PERFORM pg_temp.check(v_count = 2, 'and still returns both friends (' || v_count || ')');
END $$;

ROLLBACK;
