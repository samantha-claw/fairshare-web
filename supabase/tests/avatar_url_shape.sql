-- [DB] Behavioural tests for #33: `profiles.avatar_url` accepts only an avatar we can render.
--
-- The column is rendered as an `<img src>` wherever a member appears, and before this the only rule on
-- it was a 2048-character cap, so any string fitted. This file pins the four shapes the column is
-- allowed to hold - NULL, the empty string, a public object in our own `avatars` bucket, and a Google
-- account picture - and, more importantly, that the other shapes are refused. A constraint with no
-- failing case is decoration.
--
-- What this file asserts, in order:
--   1. the constraint exists, is validated, and has not replaced the length cap;
--   2. the shapes that are stored today all pass: NULL, empty, our own bucket, Google, and our own
--      bucket with the `?t=` cache-buster the app appends;
--   3. a refused host is refused - the case that matters, asserted by SQLSTATE rather than by reading
--      the constraint's text back;
--   4. the near-misses are refused too: plain http, a lookalike host that merely contains a trusted
--      name, another host's path that resembles ours, a `javascript:` URI, and a bare path;
--   5. the 2048-character cap still bites on its own.
--
-- WHAT THIS FILE CANNOT DO: prove that every stored value on Dev is covered. That was counted against
-- Dev before the constraint was written (21 NULL, 10 our bucket, 2 Google, 0 empty), not asserted
-- here.
--
-- Proven able to bite: with the migration rolled back, section 3 fails - the refused host is accepted
-- and the test says so with its own sentence.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/avatar_url_shape.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job.

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES ('u1', 'b1111111-1111-1111-1111-111111111111');

DELETE FROM public.profiles WHERE id = (SELECT v FROM t_ids WHERE k='u1');
DELETE FROM auth.users WHERE id = (SELECT v FROM t_ids WHERE k='u1');
INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'avatar@example.test', '{"username":"avatar_u1"}')
ON CONFLICT (id) DO NOTHING;

CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

-- Writes a value into the column as the owner of the row and reports 'ok' or "SQLSTATE|message".
CREATE FUNCTION pg_temp.try_avatar(p_value text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_u1  uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_out text;
BEGIN
  BEGIN
    INSERT INTO public.profiles (id, username, display_name, avatar_url)
    VALUES (v_u1, 'avatar_u1', 'Avatar U1', p_value)
    ON CONFLICT (id) DO UPDATE SET avatar_url = EXCLUDED.avatar_url;
    v_out := 'ok';
  EXCEPTION WHEN OTHERS THEN
    v_out := SQLSTATE || '|' || SQLERRM;
  END;
  RETURN v_out;
END $$;

-- 1. The rule is there, it is validated, and the cap is still its own constraint --------------------
DO $$
DECLARE
  v_validated boolean;
  v_cap       boolean;
BEGIN
  SELECT convalidated INTO v_validated
  FROM pg_constraint
  WHERE conrelid = 'public.profiles'::regclass AND conname = 'profiles_avatar_url_shape';

  PERFORM pg_temp.check(v_validated IS TRUE,
    'profiles_avatar_url_shape exists and is validated against the existing rows');

  SELECT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass AND conname = 'profiles_avatar_url_len'
  ) INTO v_cap;
  PERFORM pg_temp.check(v_cap, 'the 2048-character cap is still a separate constraint');
END $$;

-- 2. Everything stored today passes ----------------------------------------------------------------
DO $$
DECLARE
  v_r text;
BEGIN
  v_r := pg_temp.try_avatar(NULL);
  PERFORM pg_temp.check(v_r = 'ok', 'NULL is allowed (' || v_r || ')');

  v_r := pg_temp.try_avatar('');
  PERFORM pg_temp.check(v_r = 'ok', 'the empty string is allowed (' || v_r || ')');

  v_r := pg_temp.try_avatar('https://abcdefghijklmnop.supabase.co/storage/v1/object/public/avatars/b1111111-1111-1111-1111-111111111111/profile.jpg');
  PERFORM pg_temp.check(v_r = 'ok', 'a public object in our own avatars bucket is allowed (' || v_r || ')');

  v_r := pg_temp.try_avatar('https://abcdefghijklmnop.supabase.co/storage/v1/object/public/avatars/b1111111-1111-1111-1111-111111111111/profile.jpg?t=1734567890123');
  PERFORM pg_temp.check(v_r = 'ok', 'and the ?t= cache-buster the app appends is allowed (' || v_r || ')');

  v_r := pg_temp.try_avatar('https://lh3.googleusercontent.com/a/ACg8ocKexample=s96-c');
  PERFORM pg_temp.check(v_r = 'ok', 'a Google account picture is allowed (' || v_r || ')');
END $$;

-- 3. A refused host is refused ---------------------------------------------------------------------
DO $$
DECLARE
  v_r text;
BEGIN
  v_r := pg_temp.try_avatar('https://evil.example.com/avatar.png');
  PERFORM pg_temp.check(v_r LIKE '23514|%',
    'a foreign host is refused by the constraint (' || v_r || ')');

  v_r := pg_temp.try_avatar('https://tracker.example.net/pixel.gif');
  PERFORM pg_temp.check(v_r LIKE '23514|%',
    'and so is a second one, so this is not one host being special-cased (' || v_r || ')');
END $$;

-- 4. The near-misses -------------------------------------------------------------------------------
DO $$
DECLARE
  v_r text;
BEGIN
  v_r := pg_temp.try_avatar('http://abcdefghijklmnop.supabase.co/storage/v1/object/public/avatars/b1111111-1111-1111-1111-111111111111/profile.jpg');
  PERFORM pg_temp.check(v_r LIKE '23514|%', 'plain http is refused (' || v_r || ')');

  v_r := pg_temp.try_avatar('https://evil-supabase.co/storage/v1/object/public/avatars/x/y.jpg');
  PERFORM pg_temp.check(v_r LIKE '23514|%', 'a lookalike host that contains a trusted name is refused (' || v_r || ')');

  v_r := pg_temp.try_avatar('https://supabase.co.evil.com/storage/v1/object/public/avatars/x/y.jpg');
  PERFORM pg_temp.check(v_r LIKE '23514|%', 'a trusted name used as a subdomain of a foreign host is refused (' || v_r || ')');

  v_r := pg_temp.try_avatar('https://abcdefghijklmnop.supabase.co/storage/v1/object/public/other-bucket/x.jpg');
  PERFORM pg_temp.check(v_r LIKE '23514|%', 'our host but another bucket is refused (' || v_r || ')');

  v_r := pg_temp.try_avatar('https://abcdefghijklmnop.supabase.co/rest/v1/profiles?select=*');
  PERFORM pg_temp.check(v_r LIKE '23514|%', 'our host but not an object URL is refused (' || v_r || ')');

  v_r := pg_temp.try_avatar('javascript:alert(1)');
  PERFORM pg_temp.check(v_r LIKE '23514|%', 'a javascript: URI is refused (' || v_r || ')');

  v_r := pg_temp.try_avatar('/avatars/b1111111-1111-1111-1111-111111111111/profile.jpg');
  PERFORM pg_temp.check(v_r LIKE '23514|%', 'a bare path with no host is refused (' || v_r || ')');
END $$;

-- 5. The cap still bites on its own ----------------------------------------------------------------
DO $$
DECLARE
  v_long text := 'https://lh3.googleusercontent.com/a/' || repeat('x', 2100);
  v_r text;
BEGIN
  v_r := pg_temp.try_avatar(v_long);
  PERFORM pg_temp.check(v_r LIKE '23514|%',
    'an allowed host with an over-long value is still refused (' || v_r || ')');
END $$;

ROLLBACK;
