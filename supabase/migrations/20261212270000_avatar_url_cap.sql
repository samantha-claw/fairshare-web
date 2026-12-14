-- [DB] #207: bound `profiles.avatar_url`, and record that signup metadata is client-supplied.
--
-- Two gaps [API] recorded while reviewing #204, neither of which blocked it.
--
-- 1. NO LENGTH CAP. `profiles.avatar_url` is plain `text` in the baseline schema, with no cap and no
--    CHECK, and #204 added neither. A 100,018-character value stores through the trigger without
--    complaint, and the column is selected by the dashboard shell and by most of the profile RPCs, so
--    the value travels to every client that reads a profile.
--
--    The cap is applied twice on purpose, because each one stops a different writer:
--      * in `handle_new_user()`, for the one path that writes the column from signup metadata, and
--      * as a CHECK constraint, for the manual upload path and anything else that writes the column.
--    A CHECK alone would abort the `INSERT INTO auth.users` that fired the trigger - turning a bad
--    metadata value into a failed signup - which is why the function drops the value first and the
--    constraint is the backstop rather than the only guard.
--
--    OVER-LONG VALUES ARE DROPPED, NOT TRUNCATED. `left(v_avatar, 2048)` was [API]'s suggestion and it
--    is the obvious one, but it stores a URL that is guaranteed not to resolve: the app then renders a
--    broken image where it would otherwise render its placeholder. Storing NULL says "there is no
--    picture" instead of "there is a picture at an address that does not exist". 2048 is far above
--    anything a provider issues - the longest avatar on Dev is 140 characters - so this drops only
--    values that were never going to work.
--
-- 2. SIGNUP METADATA IS CLIENT-SUPPLIED. `handle_new_user()` reads `raw_user_meta_data`, and for an
--    email sign-up the client sets that data: our own `signUp` call sends only `username` and
--    `full_name`, but a crafted call to the auth endpoint can send `avatar_url` too. So the value the
--    #204 scheme filter guards is a string the client can choose, not only one Google sends. #204's
--    migration comment says this; the entry in `docs/DECISIONS.md` that ships with this change is the
--    app-side record, so nobody later treats the column as provider-trusted.
--
-- Nothing is backfilled and no row is rewritten: the constraint is added only after checking that
-- every existing value already fits, and the migration fails rather than silently truncating if one
-- does not.

-- 1. The constraint, after proving every existing row fits ----------------------------------------
DO $$
DECLARE
  v_longest integer;
BEGIN
  SELECT COALESCE(MAX(char_length(avatar_url)), 0) INTO v_longest FROM public.profiles;
  IF v_longest > 2048 THEN
    RAISE EXCEPTION 'an existing avatar_url is % characters, so the #207 cap cannot be added without deciding what to do with it', v_longest;
  END IF;
END $$;

-- Dropped first so applying this migration twice succeeds, like every other migration in the chain:
-- `ADD CONSTRAINT` alone raises on the second run.
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_avatar_url_len;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_avatar_url_len
  CHECK (avatar_url IS NULL OR char_length(avatar_url) <= 2048);

COMMENT ON CONSTRAINT profiles_avatar_url_len ON public.profiles IS
  '#207: a stored avatar URL is bounded. Over-long signup values are dropped to NULL in handle_new_user() rather than truncated.';

-- 2. The function, with the cap on the signup path -------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', pg_temp
AS $function$
DECLARE
  v_username text;
  v_full_name text;
  v_display  text;
  v_avatar   text;
BEGIN
  v_username := COALESCE(
    NULLIF(btrim(new.raw_user_meta_data->>'username'), ''),
    NULLIF(split_part(COALESCE(new.email, ''), '@', 1), ''),
    'user'
  );

  -- profiles.username carries CHECK (char_length(username) BETWEEN 3 AND 30), and the handler below
  -- only catches unique_violation. So every value this function can write is kept inside that range
  -- here: a check_violation would abort the INSERT INTO auth.users that fired this trigger, turning
  -- a long or short name into a failed signup.
  v_username := left(v_username, 30);
  IF char_length(v_username) < 3 THEN
    v_username := rpad(v_username, 3, '_');
  END IF;

  v_full_name := COALESCE(new.raw_user_meta_data->>'full_name', '');
  v_display := COALESCE(
    new.raw_user_meta_data->>'full_name',
    NULLIF(split_part(COALESCE(new.email, ''), '@', 1), ''),
    v_username
  );

  -- #106: the provider picture. `avatar_url` first because that is the key the app reads, `picture`
  -- because that is the one Google sends. Empty strings become NULL so the app draws its placeholder
  -- instead of a broken image, and a value whose scheme is not http(s) is dropped rather than stored
  -- and rendered. This filters the scheme only - it is not URL validation.
  v_avatar := COALESCE(
    NULLIF(btrim(new.raw_user_meta_data->>'avatar_url'), ''),
    NULLIF(btrim(new.raw_user_meta_data->>'picture'), '')
  );
  IF v_avatar IS NOT NULL AND v_avatar !~* '^https?://' THEN
    v_avatar := NULL;
  END IF;

  -- #207: a stored picture URL is bounded. `profiles.avatar_url` is plain text with no cap of its own,
  -- and a 100,018-character value stores through this trigger without complaint (measured by [API] in
  -- the #204 review). Dropped rather than truncated: `left(v_avatar, 2048)` would store a URL that is
  -- guaranteed to 404, which is worse than storing nothing, because the app then shows a broken image
  -- instead of its placeholder. 2048 is the length browsers and CDNs use for a URL ceiling and is far
  -- above anything a provider issues - the longest avatar on Dev is 140 characters.
  IF v_avatar IS NOT NULL AND char_length(v_avatar) > 2048 THEN
    v_avatar := NULL;
  END IF;

  -- profiles.username is unique, case-insensitively as well. A taken name gets a suffix from the id,
  -- which is stable for this user and cannot collide with another user's. 23 + 1 + 6 = 30, so the
  -- suffixed value is inside the CHECK as well.
  IF EXISTS (SELECT 1 FROM public.profiles p WHERE lower(p.username) = lower(v_username)) THEN
    v_username := left(v_username, 23) || '_' || substr(replace(new.id::text, '-', ''), 1, 6);
  END IF;

  INSERT INTO public.profiles (id, username, full_name, display_name, avatar_url, is_public)
  VALUES (new.id, v_username, v_full_name, v_display, v_avatar, false)
  ON CONFLICT (id) DO NOTHING;

  RETURN new;
EXCEPTION
  WHEN unique_violation THEN
    -- A signup must never fail because of a profile row. The id is unique by construction; the name
    -- is cut to the CHECK's upper bound, so this safety net cannot itself raise check_violation.
    INSERT INTO public.profiles (id, username, full_name, display_name, avatar_url, is_public)
    VALUES (
      new.id,
      left('user_' || replace(new.id::text, '-', ''), 30),
      v_full_name,
      v_display,
      v_avatar,
      false
    )
    ON CONFLICT (id) DO NOTHING;
    RETURN new;
END;
$function$;

-- The revokes are repeated because `CREATE OR REPLACE` does not carry an ACL, and the pin and the
-- SECURITY DEFINER attribute are re-stated so this migration is safe to apply twice.
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM anon;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM authenticated;

-- 3. Guard ------------------------------------------------------------------------------------------
DO $$
DECLARE
  v_missing text[] := ARRAY[]::text[];
  v_src text;
BEGIN
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = 'public.handle_new_user()'::regprocedure;

  IF v_src IS NULL THEN
    v_missing := array_append(v_missing, 'handle_new_user() missing');
  ELSIF position('2048' in v_src) = 0 THEN
    v_missing := array_append(v_missing, 'the function does not apply the 2048 cap');
  ELSIF position('avatar_url' in v_src) = 0 THEN
    v_missing := array_append(v_missing, 'the function no longer reads avatar_url (#106 regressed)');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass AND conname = 'profiles_avatar_url_len'
  ) THEN
    v_missing := array_append(v_missing, 'profiles_avatar_url_len missing');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid = 'public.handle_new_user()'::regprocedure
      AND prosecdef
      AND proconfig::text LIKE '%search_path=public, pg_temp%'
  ) THEN
    v_missing := array_append(v_missing, 'the function lost its SECURITY DEFINER or its search_path pin');
  END IF;

  IF has_function_privilege('anon', 'public.handle_new_user()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.handle_new_user()', 'EXECUTE') THEN
    v_missing := array_append(v_missing, 'a client role can execute handle_new_user()');
  END IF;

  IF array_length(v_missing, 1) IS NOT NULL THEN
    RAISE EXCEPTION 'the avatar_url cap is not in the state #207 requires: %', array_to_string(v_missing, ', ');
  END IF;
END $$;
