-- Rollback for 20261221185000_backfill_username_normalise (#382).
--
-- Puts `backfill_missing_profiles()` back to the definition it had before this migration: the email's
-- local part verbatim, a short value padded with underscores, 'user' when there is neither metadata
-- nor an email. Nothing else refers to the function and no row is touched.
--
-- Run this only after 20261221190000_profiles_username_charset_check has been rolled back, or not at all:
-- the restored definition can write names that the charset CHECK refuses, which is the state this
-- migration removed.

CREATE OR REPLACE FUNCTION public.backfill_missing_profiles()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', pg_temp
AS $function$
DECLARE
  r          record;
  v_username text;
  v_full_name text;
  v_display  text;
  v_avatar   text;
  v_rows     integer;
  v_inserted integer := 0;
BEGIN
  FOR r IN
    SELECT u.id, u.email, u.raw_user_meta_data
    FROM auth.users u
    LEFT JOIN public.profiles p ON p.id = u.id
    WHERE p.id IS NULL
    ORDER BY u.id
  LOOP
    -- The same three-step choice handle_new_user() makes.
    v_username := COALESCE(
      NULLIF(btrim(r.raw_user_meta_data->>'username'), ''),
      NULLIF(split_part(COALESCE(r.email, ''), '@', 1), ''),
      'user'
    );

    -- Stay inside CHECK (char_length(username) BETWEEN 3 AND 30) by construction: a check_violation
    -- here would abort the whole loop rather than one row.
    v_username := left(v_username, 30);
    IF char_length(v_username) < 3 THEN
      v_username := rpad(v_username, 3, '_');
    END IF;

    v_full_name := COALESCE(r.raw_user_meta_data->>'full_name', '');
    v_display := COALESCE(
      r.raw_user_meta_data->>'full_name',
      NULLIF(split_part(COALESCE(r.email, ''), '@', 1), ''),
      v_username
    );

    -- Taken, case-insensitively, is what the unique index will refuse. 23 + 1 + 6 = 30.
    -- #106/#207: the provider picture, filtered exactly as the trigger filters it. `avatar_url` first
    -- because that is the key the app reads, `picture` because that is the one Google sends; empty
    -- strings become NULL, a non-http(s) scheme is dropped, and anything over 2048 characters is
    -- dropped rather than truncated, because a cut URL is a guaranteed broken image.
    v_avatar := COALESCE(
      NULLIF(btrim(r.raw_user_meta_data->>'avatar_url'), ''),
      NULLIF(btrim(r.raw_user_meta_data->>'picture'), '')
    );
    IF v_avatar IS NOT NULL AND v_avatar !~* '^https?://' THEN
      v_avatar := NULL;
    END IF;
    IF v_avatar IS NOT NULL AND char_length(v_avatar) > 2048 THEN
      v_avatar := NULL;
    END IF;

    -- Taken, case-insensitively, is what the unique index will refuse. 23 + 1 + 6 = 30.
    IF EXISTS (SELECT 1 FROM public.profiles p WHERE lower(p.username) = lower(v_username)) THEN
      v_username := left(v_username, 23) || '_' || substr(replace(r.id::text, '-', ''), 1, 6);
    END IF;

    BEGIN
      INSERT INTO public.profiles (id, username, full_name, display_name, avatar_url, is_public)
      VALUES (r.id, v_username, v_full_name, v_display, v_avatar, false)
      ON CONFLICT (id) DO NOTHING;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
    EXCEPTION
      WHEN unique_violation THEN
        -- The id is unique by construction and the name is inside the CHECK, so this cannot raise
        -- again. Same safety net the trigger keeps.
        INSERT INTO public.profiles (id, username, full_name, display_name, avatar_url, is_public)
        VALUES (r.id, left('user_' || replace(r.id::text, '-', ''), 30), v_full_name, v_display,
                v_avatar, false)
        ON CONFLICT (id) DO NOTHING;
        GET DIAGNOSTICS v_rows = ROW_COUNT;
    END;

    v_inserted := v_inserted + v_rows;
  END LOOP;

  RETURN v_inserted;
END;
$function$;

REVOKE ALL ON FUNCTION public.backfill_missing_profiles() FROM PUBLIC, anon, authenticated;
