-- [DB] #33: the signup trigger applies the same avatar rule the column enforces.
--
-- WHY THIS MUST SHIP WITH 20261217194000_avatar_url_shape. `handle_new_user()` writes the provider
-- picture from `auth.users.raw_user_meta_data` straight into `profiles.avatar_url`, inside the trigger
-- that fires on signup. The column now carries a CHECK, and a `check_violation` raised there does not
-- stop at the profile row: it aborts the `INSERT INTO auth.users` that fired the trigger. A picture
-- from a host we do not recognise would cost that user their account, not their avatar.
--
-- This file runs first, and the constraint migration that follows refuses to apply unless this
-- filter is present, so the two cannot land apart in the direction that matters.
--
-- So the trigger applies the column's rule first and drops a value that fails it to NULL, which is
-- what the app draws as its placeholder. This is the rule the function already applies twice, to
-- over-long values and to non-http schemes; it is the same rule, applied once more, at the only place
-- that can write an unrecognised host.
--
-- NOTHING ELSE CHANGES. The body below is the 20261212270000 body with the scheme test replaced by the
-- shape test; the username clamping, the collision suffix, the unique_violation fallback, the
-- `is_public false`, the search_path pin and the three revokes are unchanged.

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
  -- instead of a broken image.
  v_avatar := COALESCE(
    NULLIF(btrim(new.raw_user_meta_data->>'avatar_url'), ''),
    NULLIF(btrim(new.raw_user_meta_data->>'picture'), '')
  );

  -- #33: and the value must be one `profiles.avatar_url` accepts - a public object in our own avatars
  -- bucket, or a Google account picture. The same expression is in the column's CHECK; it is repeated
  -- here because a check_violation raised from this trigger aborts the signup that fired it, so an
  -- unrecognised host has to become NULL before the INSERT rather than be refused by it.
  IF v_avatar IS NOT NULL
     AND v_avatar !~ '^https://([a-z0-9-]+\.supabase\.co/storage/v1/object/public/avatars/|[a-z0-9-]+\.googleusercontent\.com/)' THEN
    v_avatar := NULL;
  END IF;

  -- #207: a stored picture URL is bounded. Dropped rather than truncated, because `left(v_avatar,
  -- 2048)` would store a URL guaranteed to 404, which renders as a broken image instead of the
  -- placeholder. 2048 is far above anything a provider issues - the longest avatar on Dev is 140.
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

-- Guard: the properties that keep a signup alive. Asserted at this point in the chain so a later
-- migration that recreates the function without them fails the apply rather than the signup.
DO $$
DECLARE
  v_missing text[] := ARRAY[]::text[];
  v_src text;
  v_pin text;
BEGIN
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = 'public.handle_new_user()'::regprocedure;

  IF v_src IS NULL THEN
    v_missing := array_append(v_missing, 'handle_new_user() missing');
  ELSE
    IF position('googleusercontent' in v_src) = 0 THEN
      v_missing := array_append(v_missing, 'the function does not filter the picture host (#33 regressed)');
    END IF;
    IF position('2048' in v_src) = 0 THEN
      v_missing := array_append(v_missing, 'the function does not apply the 2048 cap');
    END IF;
    IF position('avatar_url' in v_src) = 0 THEN
      v_missing := array_append(v_missing, 'the function no longer reads avatar_url (#106 regressed)');
    END IF;
  END IF;

  SELECT array_to_string(p.proconfig, ',') INTO v_pin
  FROM pg_proc p WHERE p.oid = 'public.handle_new_user()'::regprocedure;
  IF v_pin IS DISTINCT FROM 'search_path=public, pg_temp' THEN
    v_missing := array_append(v_missing, 'the function lost its search_path pin');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid = 'public.handle_new_user()'::regprocedure AND prosecdef
  ) THEN
    v_missing := array_append(v_missing, 'the function lost SECURITY DEFINER');
  END IF;

  IF has_function_privilege('anon', 'public.handle_new_user()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.handle_new_user()', 'EXECUTE') THEN
    v_missing := array_append(v_missing, 'a client role can execute the trigger function');
  END IF;

  IF array_length(v_missing, 1) > 0 THEN
    RAISE EXCEPTION 'handle_new_user() guard failed: %', array_to_string(v_missing, '; ');
  END IF;
END $$;
