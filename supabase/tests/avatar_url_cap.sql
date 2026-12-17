-- [DB] #207: the avatar_url cap, on both writers.
--
-- Two writers reach `profiles.avatar_url`: the signup trigger, which reads client-supplied metadata,
-- and the manual upload. The cap has to hold on both, and it has to drop rather than truncate - a
-- truncated URL is a guaranteed 404 that renders as a broken image instead of the app's placeholder.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/avatar_url_cap.sql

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

-- 1. The constraint exists and is what the column needs --------------------------------------------
DO $$
DECLARE
  v_def text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def
  FROM pg_constraint
  WHERE conrelid = 'public.profiles'::regclass AND conname = 'profiles_avatar_url_len';

  PERFORM pg_temp.check(v_def IS NOT NULL, 'profiles_avatar_url_len exists');
  PERFORM pg_temp.check(v_def LIKE '%2048%', 'the constraint caps at 2048 (' || coalesce(v_def, 'missing') || ')');
END $$;

-- 2. The signup path drops an over-long value, and keeps a value exactly at the cap -----------------
DO $$
DECLARE
  v_ok   uuid := 'd1111111-1111-1111-1111-111111111111';
  v_long uuid := 'd2222222-2222-2222-2222-222222222222';
  v_edge uuid := 'd3333333-3333-3333-3333-333333333333';
  v_row  record;
BEGIN
  DELETE FROM public.profiles WHERE id IN (v_ok, v_long, v_edge);
  DELETE FROM auth.users WHERE id IN (v_ok, v_long, v_edge);

  -- A normal provider URL still lands.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_ok, 'cap_ok@example.test',
          json_build_object('username', 'cap_ok', 'avatar_url', 'https://lh3.googleusercontent.com/a/photo.jpg'));
  SELECT avatar_url INTO v_row FROM public.profiles WHERE id = v_ok;
  PERFORM pg_temp.check(v_row.avatar_url = 'https://lh3.googleusercontent.com/a/photo.jpg',
    'a normal avatar URL still lands (found ' || coalesce(v_row.avatar_url, 'NULL') || ')');

  -- 3000 characters: dropped, not truncated.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_long, 'cap_long@example.test',
          json_build_object('username', 'cap_long',
                            'avatar_url', 'https://lh3.googleusercontent.com/' || repeat('a', 2976)));
  SELECT avatar_url INTO v_row FROM public.profiles WHERE id = v_long;
  PERFORM pg_temp.check(v_row.avatar_url IS NULL,
    'an over-long avatar URL is dropped to NULL, not truncated (found ' || coalesce(v_row.avatar_url, 'NULL') || ')');

  -- Exactly 2048 characters: kept, because the cap is a ceiling and not a target.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_edge, 'cap_edge@example.test',
          json_build_object('username', 'cap_edge',
                            'avatar_url', 'https://lh3.googleusercontent.com/' || repeat('b', 2014)));
  SELECT avatar_url INTO v_row FROM public.profiles WHERE id = v_edge;
  PERFORM pg_temp.check(char_length(v_row.avatar_url) = 2048,
    'a value exactly at the cap is kept (length ' || coalesce(char_length(v_row.avatar_url)::text, 'NULL') || ')');
END $$;

-- 3. The backstop holds for the other writer -------------------------------------------------------
DO $$
DECLARE
  v_ok uuid := 'd1111111-1111-1111-1111-111111111111';
  v_refused boolean := false;
BEGIN
  BEGIN
    UPDATE public.profiles SET avatar_url = 'https://lh3.googleusercontent.com/' || repeat('c', 3000) WHERE id = v_ok;
  EXCEPTION WHEN check_violation THEN
    v_refused := true;
  END;
  PERFORM pg_temp.check(v_refused,
    'a direct write over the cap is refused by the constraint, not silently truncated');

  PERFORM pg_temp.check(
    (SELECT avatar_url FROM public.profiles WHERE id = v_ok) = 'https://lh3.googleusercontent.com/a/photo.jpg',
    'and the row is unchanged after the refused write');
END $$;

-- 4. #106's behaviour is untouched by the cap ------------------------------------------------------
DO $$
DECLARE
  v_pic uuid := 'd4444444-4444-4444-4444-444444444444';
  v_js  uuid := 'd5555555-5555-5555-5555-555555555555';
  v_row record;
BEGIN
  DELETE FROM public.profiles WHERE id IN (v_pic, v_js);
  DELETE FROM auth.users WHERE id IN (v_pic, v_js);

  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_pic, 'cap_pic@example.test',
          json_build_object('username', 'cap_pic', 'picture', 'https://lh3.googleusercontent.com/b/photo.jpg'));
  SELECT avatar_url INTO v_row FROM public.profiles WHERE id = v_pic;
  PERFORM pg_temp.check(v_row.avatar_url = 'https://lh3.googleusercontent.com/b/photo.jpg',
    'the picture key still lands when avatar_url is absent');

  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_js, 'cap_js@example.test',
          json_build_object('username', 'cap_js', 'avatar_url', 'javascript:alert(1)'));
  SELECT avatar_url INTO v_row FROM public.profiles WHERE id = v_js;
  PERFORM pg_temp.check(v_row.avatar_url IS NULL, 'a non-http scheme is still dropped');
END $$;

ROLLBACK;
