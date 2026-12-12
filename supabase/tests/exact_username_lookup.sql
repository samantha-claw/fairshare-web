-- [DB] Behavioural tests for #105 Option B: the exact-name lookup.
--
-- Every call runs as a real role with a real JWT claim, and the file runs inside one transaction that
-- rolls back.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/exact_username_lookup.sql
--
-- What it pins down:
--
--   * a private profile created a moment ago is found by its exact username, which is the bug;
--   * matching is case-insensitive and trimmed, and nothing else: no prefix, no wildcards, and a `%`
--     or `_` in the input is a literal character;
--   * your own name returns nothing, and so does an empty or over-long input;
--   * a caller with no session is refused, and anon cannot call it at all;
--   * the projection is exactly the four fields a search result renders;
--   * prefix search still respects `is_public`, so #105's Option B has not quietly become an
--     enumeration endpoint.

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('caller', 'e1000000-0000-4000-8000-000000000001'),
  ('newbie', 'e1000000-0000-4000-8000-000000000002'),
  ('public', 'e1000000-0000-4000-8000-000000000003'),
  ('wild',   'e1000000-0000-4000-8000-000000000004');

-- The assertions read these ids while running as another role.
GRANT SELECT ON t_ids TO authenticated;

-- Clean slate: fixed ids, so a re-run must not inherit anything.
DELETE FROM public.friendships WHERE requester_id IN (SELECT v FROM t_ids) OR receiver_id IN (SELECT v FROM t_ids);
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids);
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids);

-- The trigger creates the profile rows (#96), which is what a real signup does.
INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='caller'), 'look_caller@example.test', '{"username":"look_caller","full_name":"Look Caller"}'),
       ((SELECT v FROM t_ids WHERE k='newbie'), 'look_newbie@example.test', '{"username":"look_newbie","full_name":"New Person"}'),
       ((SELECT v FROM t_ids WHERE k='public'), 'look_public@example.test', '{"username":"look_public","full_name":"Public Person"}'),
       ((SELECT v FROM t_ids WHERE k='wild'),   'look_wild@example.test',   '{"username":"wild_card","full_name":"Wild Card"}');

-- The new signup is private, exactly as the trigger leaves it. One control stays public.
UPDATE public.profiles SET is_public = true WHERE id = (SELECT v FROM t_ids WHERE k='public');

CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

-- Runs the lookup as the given user and returns the number of rows, plus the id it found.
CREATE FUNCTION pg_temp.lookup_as(uid uuid, input text) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE
  v_id uuid;
  v_prev text := current_setting('role');
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  SELECT f.id INTO v_id FROM public.find_user_by_exact_username(input) f;
  PERFORM set_config('role', v_prev, true);
  RETURN v_id;
END $$;

GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION pg_temp.lookup_as(uuid, text) TO authenticated;

-- 1. Catalogue: the function's shape and its access ------------------------------------------------
DO $$
DECLARE
  v_pin    text;
  v_public boolean;
  v_result text;
BEGIN
  SELECT array_to_string(p.proconfig, ',') INTO v_pin
    FROM pg_proc p WHERE p.oid = 'public.find_user_by_exact_username(text)'::regprocedure;
  PERFORM pg_temp.check(v_pin = 'search_path=public, pg_temp',
    format('find_user_by_exact_username() pins search_path to (public, pg_temp), found %s', coalesce(v_pin, 'none')));

  SELECT EXISTS (
    SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     WHERE p.oid = 'public.find_user_by_exact_username(text)'::regprocedure
       AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'
  ) INTO v_public;
  PERFORM pg_temp.check(NOT v_public, 'PUBLIC holds no EXECUTE on find_user_by_exact_username()');
  PERFORM pg_temp.check(NOT has_function_privilege('anon', 'public.find_user_by_exact_username(text)', 'EXECUTE'),
    'anon holds no EXECUTE on find_user_by_exact_username()');
  PERFORM pg_temp.check(has_function_privilege('authenticated', 'public.find_user_by_exact_username(text)', 'EXECUTE'),
    'authenticated can execute find_user_by_exact_username()');

  SELECT pg_get_function_result('public.find_user_by_exact_username(text)'::regprocedure) INTO v_result;
  PERFORM pg_temp.check(v_result = 'TABLE(id uuid, username text, display_name text, avatar_url text)',
    format('the projection is exactly the four fields a result renders, found: %s', v_result));
END $$;

-- 2. The bug itself: a private profile is found by its exact name ---------------------------------
DO $$
DECLARE
  caller uuid := (SELECT v FROM t_ids WHERE k='caller');
  newbie uuid := (SELECT v FROM t_ids WHERE k='newbie');
  pub    uuid := (SELECT v FROM t_ids WHERE k='public');
  wild   uuid := (SELECT v FROM t_ids WHERE k='wild');
BEGIN
  PERFORM pg_temp.check(pg_temp.lookup_as(caller, 'look_newbie') = newbie,
    'a private profile created a moment ago is found by its exact username');
  PERFORM pg_temp.check(pg_temp.lookup_as(caller, 'LOOK_NEWBIE') = newbie,
    'the match is case-insensitive');
  PERFORM pg_temp.check(pg_temp.lookup_as(caller, '   look_newbie   ') = newbie,
    'the input is trimmed before it is compared');
  PERFORM pg_temp.check(pg_temp.lookup_as(caller, 'look_public') = pub,
    'a public profile is found the same way');

  -- Exact only. These are the shapes a prefix search would answer and this one must not.
  PERFORM pg_temp.check(pg_temp.lookup_as(caller, 'look_new') IS NULL,
    'a prefix of a real username returns nothing');
  PERFORM pg_temp.check(pg_temp.lookup_as(caller, 'look_newb') IS NULL,
    'a near-miss prefix returns nothing');
  PERFORM pg_temp.check(pg_temp.lookup_as(caller, '%') IS NULL,
    'a bare wildcard returns nothing');
  PERFORM pg_temp.check(pg_temp.lookup_as(caller, 'look%') IS NULL,
    'a trailing wildcard is a literal, not a pattern');
  PERFORM pg_temp.check(pg_temp.lookup_as(caller, 'wild%') IS NULL,
    'a wildcard before a real suffix does not match');
  PERFORM pg_temp.check(pg_temp.lookup_as(caller, 'wild_card') = wild,
    'an underscore in a real username is matched literally, not as a pattern character');

  -- Nothing that is not a lookup.
  PERFORM pg_temp.check(pg_temp.lookup_as(caller, 'look_caller') IS NULL,
    'searching your own username returns nothing');
  PERFORM pg_temp.check(pg_temp.lookup_as(caller, '') IS NULL,
    'an empty input returns nothing');
  PERFORM pg_temp.check(pg_temp.lookup_as(caller, '   ') IS NULL,
    'a whitespace-only input returns nothing');
  PERFORM pg_temp.check(pg_temp.lookup_as(caller, repeat('x', 31)) IS NULL,
    'an input longer than the username CHECK returns nothing');
END $$;

-- 3. Who may call it -------------------------------------------------------------------------------
DO $$
DECLARE
  caller uuid := (SELECT v FROM t_ids WHERE k='caller');
  v_state text;
  v_prev text := current_setting('role');
BEGIN
  -- Signed-in role, but no session: auth.uid() is null, so the function refuses rather than returning
  -- rows for a caller it cannot identify.
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', '', true);
  BEGIN
    PERFORM public.find_user_by_exact_username('look_newbie');
    v_state := 'no error';
  EXCEPTION WHEN insufficient_privilege THEN
    v_state := 'refused';
  END;
  PERFORM set_config('role', v_prev, true);
  PERFORM pg_temp.check(v_state = 'refused',
    format('a caller with no session is refused, got: %s', v_state));

  -- anon cannot even reach it.
  PERFORM set_config('role', 'anon', true);
  BEGIN
    PERFORM public.find_user_by_exact_username('look_newbie');
    v_state := 'no error';
  EXCEPTION WHEN insufficient_privilege THEN
    v_state := 'refused';
  END;
  PERFORM set_config('role', v_prev, true);
  PERFORM pg_temp.check(v_state = 'refused',
    format('anon is refused on find_user_by_exact_username(), got: %s', v_state));

  PERFORM pg_temp.check(caller IS NOT NULL, 'fixture sanity: caller exists');
END $$;

-- 4. Prefix search still respects visibility -------------------------------------------------------
DO $$
DECLARE
  caller uuid := (SELECT v FROM t_ids WHERE k='caller');
  n integer;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', caller, 'role', 'authenticated')::text, true);

  -- The private profile must not appear in prefix search, which is the surface #105 Option B leaves
  -- alone until a rate limiter exists (#31).
  SELECT count(*) INTO n FROM public.search_users_by_username('look_newb');
  PERFORM pg_temp.check(n = 0, format('prefix search still hides a private profile, found %s rows', n));

  SELECT count(*) INTO n FROM public.search_users_by_username('look_publ');
  PERFORM pg_temp.check(n = 1, format('prefix search still finds a public profile, found %s rows', n));
END $$;

ROLLBACK;
