-- [DB] Behavioural tests for #62: a username availability check that answers before there is a
-- session, and answers the same question the unique index will.
--
-- The bug this pins shut: every policy on `public.profiles` is `TO authenticated`, so the register
-- page's two direct queries return zero rows under `anon` and every name reads as available. The
-- first availability answer a caller ever gets is the database's own error at `auth.signUp`.
--
-- What this file asserts, in order:
--   1. `anon` can call it at all, and gets a boolean and nothing else;
--   2. it says false for a taken name, including one that differs only in case - which is the case
--      the old `check_username_available` got wrong;
--   3. it says true for a free name, after trimming;
--   4. malformed input returns false rather than raising;
--   5. the answer agrees with the index: where it says false, an insert raises 23505; where it says
--      true, the insert succeeds. This is the assertion that stops the function drifting from the
--      constraint, which is exactly how the old one failed;
--   6. a departed account's anonymised name is taken and its old name is free;
--   7. the structure: SECURITY DEFINER, pinned search path, boolean result, and the grants are
--      deliberate - `anon` may execute this and holds no privilege on the table itself.
--
-- Proven able to bite: with the comparison changed to case-sensitive, or with the function's body
-- made to return true unconditionally, assertions 2 and 5 fail with their own sentences.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/username_available.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job.

\set ON_ERROR_STOP on
BEGIN;

-- Fixtures -----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', '11111111-1111-1111-1111-111111111111'),
  ('u2', '22222222-2222-2222-2222-222222222222'),
  ('u3', '33333333-3333-3333-3333-333333333333'),  -- a live auth user with no profile row, for inserts
  ('u4', '44444444-4444-4444-4444-444444444444');

DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids);
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids);

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'un1@example.test', '{"username":"taken_name"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'un2@example.test', '{"username":"gone_name"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'un3@example.test', '{"username":"spare_three"}'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'un4@example.test', '{"username":"spare_four"}')
ON CONFLICT (id) DO NOTHING;

-- u3 and u4 exist in auth.users so the profile foreign key is satisfied, and their profile rows are
-- removed so their names are genuinely free for the insert assertions below.
DELETE FROM public.profiles WHERE id IN ((SELECT v FROM t_ids WHERE k='u3'), (SELECT v FROM t_ids WHERE k='u4'));

-- handle_new_user() wrote these rows; the names are set explicitly so the file does not depend on
-- the trigger's own normalisation.
INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'taken_name', 'Taken'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'gone_name', 'Gone')
ON CONFLICT (id) DO UPDATE SET username = EXCLUDED.username, deleted_at = NULL;

-- Helpers -----------------------------------------------------------------------------------------
CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

-- Calls the function as anon, with no JWT claim at all, and returns 'true'/'false' or "SQLSTATE|msg".
CREATE FUNCTION pg_temp.available_as_anon(p_username text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_prev  text := current_setting('role');
  v_state text;
  v_out   boolean;
BEGIN
  PERFORM set_config('role', 'anon', true);
  BEGIN
    EXECUTE 'SELECT public.username_available($1)' INTO v_out USING p_username;
    v_state := v_out::text;
  EXCEPTION WHEN OTHERS THEN
    v_state := SQLSTATE || '|' || SQLERRM;
  END;
  PERFORM set_config('role', v_prev, true);
  RETURN v_state;
END $$;

CREATE FUNCTION pg_temp.available(p_username text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', pg_temp AS $$
  SELECT public.username_available(p_username);
$$;

-- 1. anon can call it, and it is a boolean --------------------------------------------------------
DO $$
DECLARE
  v_taken text := pg_temp.available_as_anon('taken_name');
  v_free  text := pg_temp.available_as_anon('free_name_here');
BEGIN
  PERFORM pg_temp.check(v_taken = 'false',
    'anon gets a boolean answer for a taken name, not an error (' || v_taken || ')');
  PERFORM pg_temp.check(v_free = 'true',
    'and for a free name (' || v_free || ')');

  PERFORM pg_temp.check(
    pg_get_function_result('public.username_available(text)'::regprocedure) = 'boolean',
    'the function returns boolean and nothing else');

  PERFORM pg_temp.check(
    (SELECT prosecdef FROM pg_proc WHERE oid = 'public.username_available(text)'::regprocedure),
    'it is SECURITY DEFINER, or anon could not see the table at all');

  PERFORM pg_temp.check(
    (SELECT proconfig FROM pg_proc WHERE oid = 'public.username_available(text)'::regprocedure)
      = ARRAY['search_path=public, pg_temp'],
    'its search path is pinned to public, pg_temp');

  PERFORM pg_temp.check(
    has_function_privilege('anon', 'public.username_available(text)', 'EXECUTE'),
    'anon may execute it, deliberately');

  PERFORM pg_temp.check(
    NOT has_table_privilege('anon', 'public.profiles', 'SELECT'),
    'and anon still holds no privilege on profiles itself, so this function is the only way in');
END $$;

-- 2. taken, free, trimmed, and case ---------------------------------------------------------------
DO $$
DECLARE
  v_taken uuid := (SELECT v FROM t_ids WHERE k='u1');
BEGIN
  PERFORM pg_temp.check(pg_temp.available('taken_name') IS FALSE,
    'a taken name is not available');
  PERFORM pg_temp.check(pg_temp.available('TAKEN_NAME') IS FALSE,
    'and neither is the same name in another case, which the old check got wrong');
  PERFORM pg_temp.check(pg_temp.available('Taken_Name') IS FALSE,
    'nor in mixed case, because the unique index is on lower(username)');
  PERFORM pg_temp.check(pg_temp.available('  taken_name  ') IS FALSE,
    'surrounding whitespace is trimmed rather than making a different name');
  PERFORM pg_temp.check(pg_temp.available('free_name_here') IS TRUE,
    'a free name is available');
  PERFORM pg_temp.check(pg_temp.available('  free_name_here  ') IS TRUE,
    'and stays available when trimmed');
END $$;

-- 3. malformed input is false, not an error --------------------------------------------------------
DO $$
DECLARE
  v_long text := repeat('a', 31);
BEGIN
  PERFORM pg_temp.check(pg_temp.available('ab') IS FALSE, 'two characters is not available');
  PERFORM pg_temp.check(pg_temp.available(v_long) IS FALSE, 'thirty-one characters is not available');
  PERFORM pg_temp.check(pg_temp.available('has space') IS FALSE, 'a space is not available');
  PERFORM pg_temp.check(pg_temp.available('has-dash') IS FALSE, 'a dash is not available');
  PERFORM pg_temp.check(pg_temp.available('has.dot') IS FALSE, 'a dot is not available');
  PERFORM pg_temp.check(pg_temp.available('') IS FALSE, 'an empty string is not available');
  PERFORM pg_temp.check(pg_temp.available(NULL) IS FALSE, 'null is not available');
  PERFORM pg_temp.check(pg_temp.available(repeat('a', 30)) IS TRUE,
    'thirty characters is available, so the boundary is the constraint and not something shorter');
END $$;

-- 4. the answer agrees with the index --------------------------------------------------------------
-- This is the assertion the old function would fail: it said a differently-cased name was free while
-- the index refused the insert.
DO $$
DECLARE
  v_dup  boolean;
  v_free boolean;
  v_sqlstate text;
BEGIN
  v_dup := pg_temp.available('taken_name');
  PERFORM pg_temp.check(v_dup IS FALSE, 'the function says the taken name is unavailable');

  -- The exact duplicate is refused by profiles_username_unique.
  BEGIN
    INSERT INTO public.profiles (id, username)
    VALUES ((SELECT v FROM t_ids WHERE k='u3'), 'taken_name');
    v_sqlstate := 'inserted';
  EXCEPTION WHEN unique_violation THEN
    v_sqlstate := '23505';
  END;
  PERFORM pg_temp.check(v_sqlstate = '23505',
    'an insert of the exact same name raises the unique violation, so the two agree (got ' || v_sqlstate || ')');

  -- A case-only duplicate can no longer reach profiles_username_ci_idx: #382's charset CHECK refuses
  -- the mixed-case row first, with 23514. So the assertion is the new rule, and the index's
  -- case-insensitivity is asserted by its definition in the next block rather than by an insert that
  -- can no longer happen.
  BEGIN
    INSERT INTO public.profiles (id, username)
    VALUES ((SELECT v FROM t_ids WHERE k='u3'), 'TAKEN_name');
    v_sqlstate := 'inserted';
  EXCEPTION WHEN check_violation THEN
    v_sqlstate := '23514';
  END;
  PERFORM pg_temp.check(v_sqlstate = '23514',
    'a mixed-case username is refused by the charset check before any index sees it (got ' || v_sqlstate || ')');

  PERFORM pg_temp.check(
    EXISTS (
      SELECT 1 FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = 'profiles'
        AND indexname = 'profiles_username_ci_idx'
        AND indexdef ILIKE '%lower(username)%'
    ),
    'the case-insensitive unique index is still there, so a mixed-case duplicate would collide if one could be written');

  v_free := pg_temp.available('brand_new_name');
  PERFORM pg_temp.check(v_free IS TRUE, 'the function says a new name is available');

  BEGIN
    INSERT INTO public.profiles (id, username)
    VALUES ((SELECT v FROM t_ids WHERE k='u4'), 'brand_new_name');
    v_sqlstate := 'inserted';
  EXCEPTION WHEN unique_violation THEN
    v_sqlstate := '23505';
  END;
  PERFORM pg_temp.check(v_sqlstate = 'inserted',
    'and that name inserts cleanly, so "available" means insertable (got ' || v_sqlstate || ')');
END $$;

-- 5. a departed account: anonymised name taken, old name free --------------------------------------
DO $$
DECLARE
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_anon_name text;
BEGIN
  UPDATE public.profiles
     SET username = 'deleted_user_' || left(v_u2::text, 8),
         display_name = NULL,
         avatar_url = NULL,
         bio = '',
         is_public = false,
         deleted_at = now()
   WHERE id = v_u2;

  SELECT username INTO v_anon_name FROM public.profiles WHERE id = v_u2;

  PERFORM pg_temp.check(pg_temp.available(v_anon_name) IS FALSE,
    'the anonymised name of a departed account is taken, because its row still holds it');
  PERFORM pg_temp.check(pg_temp.available('gone_name') IS TRUE,
    'and the name it used to hold is free again');
END $$;

-- 6. the superseded function is gone ---------------------------------------------------------------
DO $$
BEGIN
  PERFORM pg_temp.check(
    to_regprocedure('public.check_username_available(text)') IS NULL,
    'check_username_available is dropped, so there is one availability path and not two');
END $$;

ROLLBACK;
