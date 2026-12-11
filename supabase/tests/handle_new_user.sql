-- [DB] Behavioural tests for on_auth_user_created, codified in #96.
--
-- The trigger is what creates the profile row for a new auth user, so these assertions are about what
-- a signup actually gets, not about the function in isolation:
--
--   * the profile exists, exactly once, with is_public false;
--   * the username comes from the metadata, then from the email, and never fails the auth insert when
--     it is already taken;
--   * a repeated insert does not create a second profile, and the app inserting its own row afterwards
--     does not either;
--   * the function is pinned, and no client role can execute it.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/handle_new_user.sql
--
-- The whole file runs in one transaction and rolls back.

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

-- 1. Catalogue: pinned, not executable by a client role, attached to auth.users ---------------------
DO $$
DECLARE
  v_pin    text;
  v_public boolean;
  v_trg    boolean;
BEGIN
  SELECT array_to_string(p.proconfig, ',') INTO v_pin
  FROM pg_proc p WHERE p.oid = 'public.handle_new_user()'::regprocedure;

  PERFORM pg_temp.check(v_pin = 'search_path=public, pg_temp',
    format('handle_new_user() pins search_path to (public, pg_temp), found %s', coalesce(v_pin, 'none')));

  SELECT EXISTS (
    SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    WHERE p.oid = 'public.handle_new_user()'::regprocedure
      AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'
  ) INTO v_public;
  PERFORM pg_temp.check(NOT v_public, 'PUBLIC holds no EXECUTE on handle_new_user()');

  PERFORM pg_temp.check(
    NOT has_function_privilege('anon', 'public.handle_new_user()', 'EXECUTE'),
    'anon holds no EXECUTE on handle_new_user()');
  PERFORM pg_temp.check(
    NOT has_function_privilege('authenticated', 'public.handle_new_user()', 'EXECUTE'),
    'authenticated holds no EXECUTE on handle_new_user()');

  SELECT EXISTS (
    SELECT 1 FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'auth' AND c.relname = 'users'
      AND t.tgname = 'on_auth_user_created' AND NOT t.tgisinternal
  ) INTO v_trg;
  PERFORM pg_temp.check(v_trg, 'on_auth_user_created is attached to auth.users');
END $$;

-- 2. Behaviour, as the auth insert that fires it -----------------------------------------------
DO $$
DECLARE
  v_meta uuid := '9a000000-0000-4000-8000-000000000001';
  v_plain uuid := '9a000000-0000-4000-8000-000000000002';
  v_taken uuid := '9a000000-0000-4000-8000-000000000003';
  v_bare uuid := '9a000000-0000-4000-8000-000000000004';
  v_row  record;
  v_n    integer;
BEGIN
  -- Start from a clean slate; the ids are fixed, so a re-run must not inherit anything.
  DELETE FROM public.profiles WHERE id IN (v_meta, v_plain, v_taken, v_bare);
  DELETE FROM auth.users WHERE id IN (v_meta, v_plain, v_taken, v_bare);

  -- A username that is already taken, by a user who is not this one. It has to be a real auth user,
  -- because profiles.id references auth.users; the trigger is what creates its profile row.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES ('9a000000-0000-4000-8000-0000000000ff', 'owner@example.test', '{"username":"taken_name"}');

  -- 2a. Metadata username and full name.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_meta, 'meta@example.test', '{"username":"from_meta","full_name":"Meta Person"}');

  SELECT count(*) INTO v_n FROM public.profiles WHERE id = v_meta;
  PERFORM pg_temp.check(v_n = 1, 'one profile is created for a new auth user');

  SELECT * INTO v_row FROM public.profiles WHERE id = v_meta;
  PERFORM pg_temp.check(v_row.username = 'from_meta',
    format('username comes from the metadata, found %s', v_row.username));
  PERFORM pg_temp.check(v_row.display_name = 'Meta Person',
    format('display_name comes from the metadata, found %s', v_row.display_name));
  PERFORM pg_temp.check(v_row.is_public = false, 'a new profile is not public');

  -- 2b. No metadata at all: the email prefix, as Dev does today.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_plain, 'plain.user@example.test', '{}');

  SELECT * INTO v_row FROM public.profiles WHERE id = v_plain;
  PERFORM pg_temp.check(v_row.username = 'plain.user',
    format('username falls back to the email prefix, found %s', v_row.username));
  PERFORM pg_temp.check(v_row.is_public = false, 'the email-prefix profile is not public');

  -- 2c. A taken username must not fail the signup.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_taken, 'taken@example.test', '{"username":"taken_name"}');

  SELECT * INTO v_row FROM public.profiles WHERE id = v_taken;
  PERFORM pg_temp.check(v_row.id = v_taken,
    'a signup with a taken username still gets a profile');
  PERFORM pg_temp.check(v_row.username <> 'taken_name',
    format('the taken username is not reused, found %s', v_row.username));
  PERFORM pg_temp.check(v_row.is_public = false, 'the collision-resolved profile is not public');

  -- 2d. No metadata and no email: the NOT NULL on username is still satisfied.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_bare, NULL, NULL);

  SELECT * INTO v_row FROM public.profiles WHERE id = v_bare;
  PERFORM pg_temp.check(v_row.username IS NOT NULL AND v_row.username <> '',
    format('a user with no metadata and no email still gets a username, found %s', v_row.username));
  PERFORM pg_temp.check(v_row.is_public = false, 'the no-metadata profile is not public');

  -- 2e. Idempotent: the same auth user twice, and the app's own insert afterwards.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_meta, 'meta@example.test', '{"username":"from_meta","full_name":"Meta Person"}')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.profiles (id, username, display_name)
  VALUES (v_meta, 'from_meta', 'Meta Person')
  ON CONFLICT (id) DO NOTHING;

  SELECT count(*) INTO v_n FROM public.profiles WHERE id = v_meta;
  PERFORM pg_temp.check(v_n = 1, 'a repeated insert does not create a second profile');

  -- is_public false is one of the four conditions the owner set, so it is asserted on every profile
  -- this suite created, not just the first: no path through the trigger may publish a profile.
  SELECT count(*) INTO v_n
  FROM public.profiles
  WHERE id IN (v_meta, v_plain, v_taken, v_bare) AND is_public;
  PERFORM pg_temp.check(v_n = 0,
    format('no profile created by the trigger is public, found %s that are', v_n));

  -- Clean up the taken username fixture, inside the transaction.
  DELETE FROM public.profiles WHERE id = '9a000000-0000-4000-8000-0000000000ff';
  DELETE FROM auth.users WHERE id = '9a000000-0000-4000-8000-0000000000ff';
END $$;

ROLLBACK;
