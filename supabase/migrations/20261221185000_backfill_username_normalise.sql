-- [DB] #382: the second writer stops writing names the column now refuses.
--
-- WHY THIS IS ITS OWN MIGRATION, AFTER THE NORMALISER AND BEFORE THE CHECK. `handle_new_user()` was
-- not the only path that copied an email's local part into `profiles.username`: `backfill_missing_profiles()`
-- (#64) does the same thing for users who predate the trigger, and it also padded a short local part
-- with underscores. With #382's charset CHECK on the column, that function would write
-- `first.last+tag` and be refused - an operator calling it after a restore would get a check_violation
-- on the first dotted address, mid-loop.
--
-- WHAT IT CHANGES. The username derivation now goes through `public.username_normalize()` exactly as
-- the trigger does: metadata username first, then the email's local part, lower-cased, every run
-- outside [a-z0-9_] collapsed to one underscore, edges trimmed. A value still shorter than three
-- characters gets the same system fallback the trigger writes, `user_` plus eight hex digits of the
-- id, rather than a padding of underscores. The 30-character clamp and the 23 + 1 + 6 collision suffix
-- are unchanged, so a backfilled row is still indistinguishable from a trigger-created one - which is
-- the property #64 was built on.
--
-- WHAT IT DOES NOT DO. It runs nothing. The function is replaced and the caller changes; no row is
-- touched here, and no backfill is re-run. A row already stored outside the alphabet keeps its name
-- until its owner decides otherwise, which is the same position the CHECK migration takes.
--
-- ORDER MATTERS. This file sorts after `20261221180000_username_normalise` (the helper it calls) and
-- before `20261221190000_profiles_username_charset_check` (the constraint it has to satisfy), so a fresh
-- chain never has a moment where the CHECK is installed over a writer that can violate it.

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
    -- #382: the same normalisation handle_new_user() now applies, so a backfilled row cannot write a
    -- name the column's charset CHECK refuses. Metadata first, then the email's local part:
    -- `first.last+tag@` becomes `first_last_tag`, not the dotted, plussed name the app refuses.
    v_username := public.username_normalize(COALESCE(
      NULLIF(btrim(r.raw_user_meta_data->>'username'), ''),
      NULLIF(split_part(COALESCE(r.email, ''), '@', 1), ''),
      ''
    ));

    -- Stay inside CHECK (char_length(username) BETWEEN 3 AND 30) by construction: a check_violation
    -- here would abort the whole loop rather than one row.
    v_username := left(v_username, 30);
    IF char_length(v_username) < 3 THEN
      v_username := 'user_' || substr(replace(r.id::text, '-', ''), 1, 8);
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
