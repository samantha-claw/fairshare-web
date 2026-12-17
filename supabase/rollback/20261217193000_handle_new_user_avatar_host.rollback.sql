-- [DB] Rollback for #33: the signup trigger goes back to filtering the scheme only.
--
-- The body below is the 20261212270000_avatar_url_cap body verbatim: the scheme test, the 2048 cap
-- and nothing else. Roll this back only together with 20261217193000_avatar_url_shape - a trigger that
-- stops filtering a rule the column still enforces turns an unrecognised picture host back into a
-- failed signup.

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

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM anon;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM authenticated;
