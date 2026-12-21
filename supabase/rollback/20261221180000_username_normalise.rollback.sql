-- Rollback for 20261221180000_username_normalise (#382).
--
-- Restores `handle_new_user()` to the version before this migration - the one that copies the email's
-- local part verbatim - and drops the normaliser. The schema returns to exactly the state it was in:
-- a trigger that can store `first.last+tag`, and no helper function.
--
-- No data is touched in either direction. Profiles created while the normaliser was in force hold
-- names inside the app's alphabet, which the older trigger accepts like any other.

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

  v_avatar := COALESCE(
    NULLIF(btrim(new.raw_user_meta_data->>'avatar_url'), ''),
    NULLIF(btrim(new.raw_user_meta_data->>'picture'), '')
  );

  IF v_avatar IS NOT NULL
     AND v_avatar !~ '^https://([a-z0-9-]+\.supabase\.co/storage/v1/object/public/avatars/|[a-z0-9-]+\.googleusercontent\.com/)' THEN
    v_avatar := NULL;
  END IF;

  IF v_avatar IS NOT NULL AND char_length(v_avatar) > 2048 THEN
    v_avatar := NULL;
  END IF;

  IF EXISTS (SELECT 1 FROM public.profiles p WHERE lower(p.username) = lower(v_username)) THEN
    v_username := left(v_username, 23) || '_' || substr(replace(new.id::text, '-', ''), 1, 6);
  END IF;

  INSERT INTO public.profiles (id, username, full_name, display_name, avatar_url, is_public)
  VALUES (new.id, v_username, v_full_name, v_display, v_avatar, false)
  ON CONFLICT (id) DO NOTHING;

  RETURN new;
EXCEPTION
  WHEN unique_violation THEN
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

REVOKE ALL ON FUNCTION public.handle_new_user() FROM anon;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM authenticated;

DROP FUNCTION IF EXISTS public.username_normalize(text);
