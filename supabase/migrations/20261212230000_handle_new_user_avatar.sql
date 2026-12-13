-- [DB] #106: a Google sign-up gets its profile picture.
--
-- WHAT WAS WRONG. `profiles.avatar_url` had two writers: the manual upload in profile edit, and the
-- OAuth callback's own insert at signup. That insert sent an `email` key and `profiles` has no email
-- column, so it failed with PGRST204 on every stack built from these migrations and wrote nothing.
-- #42 removed it rather than repairing it, because the row it was creating is the row
-- `on_auth_user_created` already creates. The gap predates #42 and was invisible: the code that would
-- have carried Google's picture across had been failing silently since it was written.
--
-- WHY THIS IS THE RIGHT PLACE. `handle_new_user()` is now the only writer of a profile at signup
-- (#96, #42), so the provider picture belongs in that insert. Putting it back in the callback would
-- restore the second writer that #42 exists to remove, and `tests/auth-profile-writes.test.ts`
-- asserts it has not come back.
--
-- WHAT THIS CHANGES. One function body: the two INSERT paths gain an `avatar_url` column, read from
-- the auth metadata. Everything else is byte-identical to the #96 body - the username clamping, the
-- collision suffix, the `unique_violation` fallback, `is_public false`, the `search_path` pin, the
-- three REVOKEs and the trigger.
--
-- TWO KEYS, ONE VALUE. Google populates both `avatar_url` and `picture`, and Supabase copies
-- `picture` into `avatar_url` for some providers, so both are checked, `avatar_url` first. An empty
-- string becomes NULL rather than being stored: `''` renders as a broken image, while NULL is what
-- the app treats as "no picture".
--
-- A VALUE WHOSE SCHEME IS NOT HTTP(S) IS STORED AS NULL. `avatar_url` is displayed as an image
-- source, so a `javascript:` or `data:` string, or a bare path, is dropped rather than written. That
-- keeps a metadata value from becoming a script source on every surface that renders the avatar.
--
-- THIS IS A SCHEME FILTER, NOT URL VALIDATION. The test is a case-insensitive prefix match on the
-- trimmed value, so it constrains the scheme and nothing else: `https://` on its own, a userinfo
-- form, an IP literal, `localhost`, an internal hostname, an embedded CR/LF and any length all pass.
-- Do not read it as "this is a safe URL". A value whose host has to be trustworthy needs a check
-- where the value is used, not a better regex here.
--
-- THE VALUE IS NOT ONLY PROVIDER-SUPPLIED. An email sign-up's client sets `raw_user_meta_data`, so
-- this filters a string the client can choose, not only the one Google sends.
--
-- Nothing is backfilled. A profile created before this keeps `avatar_url` NULL until the user uploads
-- one or signs in again through a path that writes it; guessing a picture for existing rows would
-- mean reaching into `auth.users` metadata, which is not this migration's business.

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

-- It is a trigger function, not an RPC, and CREATE OR REPLACE does not carry the ACL over: the
-- revokes are repeated so this migration leaves the privilege state exactly as #96 left it.
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM anon;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM authenticated;

-- Guard: the properties this function must keep, asserted at this point in the chain so a later
-- migration that recreates it without them fails the apply rather than the signup.
DO $$
DECLARE
  v_pin    text;
  v_public boolean;
  v_anon   boolean;
  v_auth   boolean;
  v_src    text;
BEGIN
  SELECT array_to_string(p.proconfig, ',') INTO v_pin
  FROM pg_proc p WHERE p.oid = 'public.handle_new_user()'::regprocedure;

  IF v_pin IS DISTINCT FROM 'search_path=public, pg_temp' THEN
    RAISE EXCEPTION 'handle_new_user() must pin search_path to (public, pg_temp), found: %',
      coalesce(v_pin, 'none');
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    WHERE p.oid = 'public.handle_new_user()'::regprocedure
      AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'
  ) INTO v_public;

  IF v_public THEN
    RAISE EXCEPTION 'PUBLIC still holds EXECUTE on handle_new_user()';
  END IF;

  v_anon := has_function_privilege('anon', 'public.handle_new_user()', 'EXECUTE');
  v_auth := has_function_privilege('authenticated', 'public.handle_new_user()', 'EXECUTE');
  IF v_anon OR v_auth THEN
    RAISE EXCEPTION 'a client role still holds EXECUTE on handle_new_user() (anon=%, authenticated=%)',
      v_anon, v_auth;
  END IF;

  SELECT pg_get_functiondef(p.oid) INTO v_src
  FROM pg_proc p WHERE p.oid = 'public.handle_new_user()'::regprocedure;

  IF v_src NOT LIKE '%avatar_url%' THEN
    RAISE EXCEPTION 'handle_new_user() does not write avatar_url (#106)';
  END IF;
END $$;
