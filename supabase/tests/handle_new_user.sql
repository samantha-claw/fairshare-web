-- [DB] Behavioural tests for on_auth_user_created, codified in #96.
--
-- The trigger is what creates the profile row for a new auth user, so these assertions are about what
-- a signup actually gets, not about the function in isolation:
--
--   * the profile exists, exactly once, with is_public false;
--   * the username comes from the metadata, then from the email, and never fails the auth insert when
--     it is already taken, too long, or too short for the username_length CHECK;
--   * a repeated insert does not create a second profile, and the app inserting its own row afterwards
--     does not either;
--   * the provider picture from the auth metadata lands on the profile, from either key, with an
--     empty string becoming NULL and a non-http value dropped (#106);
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
  v_long30 uuid := '9a000000-0000-4000-8000-000000000005';
  v_longmail uuid := '9a000000-0000-4000-8000-000000000006';
  v_shortmail uuid := '9a000000-0000-4000-8000-000000000007';
  -- #106: the provider picture at signup.
  v_avatar uuid := '9a000000-0000-4000-8000-000000000008';
  v_picture uuid := '9a000000-0000-4000-8000-000000000009';
  v_emptyavatar uuid := '9a000000-0000-4000-8000-00000000000a';
  v_badavatar uuid := '9a000000-0000-4000-8000-00000000000b';
  -- #33: a picture from a host the column does not allow.
  v_foreignavatar uuid := '9a000000-0000-4000-8000-00000000000c';
  v_row  record;
  v_n    integer;
BEGIN
  -- Start from a clean slate; the ids are fixed, so a re-run must not inherit anything.
  DELETE FROM public.profiles WHERE id IN (v_meta, v_plain, v_taken, v_bare, v_long30, v_longmail, v_shortmail,
    v_avatar, v_picture, v_emptyavatar, v_badavatar, v_foreignavatar);
  DELETE FROM auth.users WHERE id IN (v_meta, v_plain, v_taken, v_bare, v_long30, v_longmail, v_shortmail,
    v_avatar, v_picture, v_emptyavatar, v_badavatar, v_foreignavatar);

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
  -- #382: the email prefix now goes through the alphabet, so `plain.user` is stored as `plain_user`.
  -- Before that migration this assertion read 'plain.user', which is the bug it now pins.
  PERFORM pg_temp.check(v_row.username = 'plain_user',
    format('username falls back to the email prefix, normalised to the app alphabet, found %s', v_row.username));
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

  -- 2d. A taken username sitting exactly on the CHECK's upper bound: the suffix must not push the
  -- result past 30, or the signup dies on check_violation instead of getting a profile.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES ('9a000000-0000-4000-8000-0000000000fd', 'long.owner@example.test',
          jsonb_build_object('username', repeat('n', 30)));

  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_long30, 'long.taken@example.test', jsonb_build_object('username', repeat('n', 30)));

  SELECT * INTO v_row FROM public.profiles WHERE id = v_long30;
  PERFORM pg_temp.check(v_row.id = v_long30,
    'a signup with a taken 30-character username still gets a profile');
  PERFORM pg_temp.check(v_row.username <> repeat('n', 30),
    'the 30-character taken username is not reused');
  PERFORM pg_temp.check(char_length(v_row.username) BETWEEN 3 AND 30,
    format('the suffixed username fits username_length, found %s characters', char_length(v_row.username)));
  PERFORM pg_temp.check(v_row.is_public = false, 'the long-name collision profile is not public');

  -- 2e. An email local part longer than 30 characters, with no collision at all.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_longmail, repeat('m', 31) || '@corp.example', '{}');

  SELECT * INTO v_row FROM public.profiles WHERE id = v_longmail;
  PERFORM pg_temp.check(v_row.username = repeat('m', 30),
    format('a 31-character email prefix is clamped to 30, found %s characters', char_length(v_row.username)));
  PERFORM pg_temp.check(v_row.is_public = false, 'the clamped email-prefix profile is not public');

  -- 2f. An email local part under the CHECK's lower bound.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_shortmail, 'ab@example.test', '{}');

  SELECT * INTO v_row FROM public.profiles WHERE id = v_shortmail;
  PERFORM pg_temp.check(char_length(v_row.username) BETWEEN 3 AND 30,
    format('a two-character email prefix is padded into range, found %s', v_row.username));
  PERFORM pg_temp.check(v_row.is_public = false, 'the padded profile is not public');

  -- 2g. No metadata and no email: the NOT NULL on username is still satisfied.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_bare, NULL, NULL);

  SELECT * INTO v_row FROM public.profiles WHERE id = v_bare;
  PERFORM pg_temp.check(v_row.username IS NOT NULL AND v_row.username <> '',
    format('a user with no metadata and no email still gets a username, found %s', v_row.username));
  PERFORM pg_temp.check(v_row.is_public = false, 'the no-metadata profile is not public');

  -- 2h. #106: the provider picture lands on the profile. Google sends both keys and Supabase copies
  -- `picture` into `avatar_url` on some providers, so both are read.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_avatar, 'avatar@example.test',
    '{"username":"with_avatar","avatar_url":"https://lh3.googleusercontent.com/a/photo.jpg"}');

  SELECT * INTO v_row FROM public.profiles WHERE id = v_avatar;
  PERFORM pg_temp.check(v_row.avatar_url = 'https://lh3.googleusercontent.com/a/photo.jpg',
    format('avatar_url comes from the metadata, found %s', coalesce(v_row.avatar_url, 'NULL')));

  -- 2i. The `picture` key alone is enough.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_picture, 'picture@example.test',
    '{"username":"with_picture","picture":"https://lh3.googleusercontent.com/b/photo.jpg"}');

  SELECT * INTO v_row FROM public.profiles WHERE id = v_picture;
  PERFORM pg_temp.check(v_row.avatar_url = 'https://lh3.googleusercontent.com/b/photo.jpg',
    format('avatar_url falls back to the picture key, found %s', coalesce(v_row.avatar_url, 'NULL')));

  -- 2j. An empty string is stored as NULL, not as '': the app draws its placeholder for NULL and a
  -- broken image for '', so the difference is visible to the user.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_emptyavatar, 'emptyavatar@example.test',
    '{"username":"empty_avatar","avatar_url":"","picture":"   "}');

  SELECT * INTO v_row FROM public.profiles WHERE id = v_emptyavatar;
  PERFORM pg_temp.check(v_row.avatar_url IS NULL,
    format('an empty avatar becomes NULL, found %L', v_row.avatar_url));

  -- 2k. A value whose scheme is not http(s) is dropped rather than stored and rendered as an image
  -- source.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_badavatar, 'badavatar@example.test',
    '{"username":"bad_avatar","avatar_url":"javascript:alert(1)"}');

  SELECT * INTO v_row FROM public.profiles WHERE id = v_badavatar;
  PERFORM pg_temp.check(v_row.avatar_url IS NULL,
    format('a non-http avatar is dropped, found %L', v_row.avatar_url));

  -- 2k-bis. #33: a picture from a host `profiles.avatar_url` does not allow costs the user their
  -- avatar, not their account. The column carries a CHECK; if the trigger let the value through, the
  -- check_violation would abort this INSERT INTO auth.users and the signup would fail.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_foreignavatar, 'foreignavatar@example.test',
    '{"username":"foreign_avatar","avatar_url":"https://evil.example.com/a.png"}');

  SELECT * INTO v_row FROM public.profiles WHERE id = v_foreignavatar;
  PERFORM pg_temp.check(v_row.id IS NOT NULL,
    'a signup whose picture host is not allowed still creates its profile');
  PERFORM pg_temp.check(v_row.avatar_url IS NULL,
    format('and the unrecognised picture becomes NULL, found %L', v_row.avatar_url));

  -- 2l. Idempotent: the same auth user twice, and the app's own insert afterwards.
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
  WHERE id IN (v_meta, v_plain, v_taken, v_bare, v_long30, v_longmail, v_shortmail,
    v_avatar, v_picture, v_emptyavatar, v_badavatar, v_foreignavatar) AND is_public;
  PERFORM pg_temp.check(v_n = 0,
    format('no profile created by the trigger is public, found %s that are', v_n));

  -- Every username this suite created is inside username_length; a value outside it would have
  -- aborted the auth insert that produced it, so this is a guard on the guard.
  SELECT count(*) INTO v_n
  FROM public.profiles
  WHERE id IN (v_meta, v_plain, v_taken, v_bare, v_long30, v_longmail, v_shortmail,
    v_avatar, v_picture, v_emptyavatar, v_badavatar, v_foreignavatar)
    AND char_length(username) NOT BETWEEN 3 AND 30;
  PERFORM pg_temp.check(v_n = 0,
    format('every username the trigger created is 3 to 30 characters, found %s outside', v_n));

  -- Clean up the taken username fixtures, inside the transaction.
  DELETE FROM public.profiles WHERE id = '9a000000-0000-4000-8000-0000000000ff';
  DELETE FROM auth.users WHERE id = '9a000000-0000-4000-8000-0000000000ff';
  DELETE FROM public.profiles WHERE id = '9a000000-0000-4000-8000-0000000000fd';
  DELETE FROM auth.users WHERE id = '9a000000-0000-4000-8000-0000000000fd';
END $$;

ROLLBACK;
