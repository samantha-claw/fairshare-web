-- [DB] #64: fill in the profile rows that predate the trigger.
--
-- THE GAP. Eight auth users on Dev have no `public.profiles` row - all created in a four-day window in
-- February, all of whom have signed in at least once, and every user created after that window has a
-- row. `on_auth_user_created` fires on INSERT into `auth.users`, so it can never repair them, and
-- nothing else in the app can either: the callback insert that used to try sent an `email` key to a
-- table with no `email` column, so it failed before writing anything (#42).
--
-- What that costs the person: `hooks/use-profile.ts` fetches with `.single()`, so a missing row raises
-- PGRST116 and the page shows "Profile Not Found" with a Go Back button. Their profile exists in
-- spirit - they are signed in - and nothing in the product can create it for them.
--
-- THE SHAPE OF THE ROW. It is not invented here: it is the same algorithm `handle_new_user()`
-- (20261211220000) applies to a new signup, so a backfilled row is indistinguishable from a
-- trigger-created one. Metadata username first, then the email local part, then 'user'; clamped into
-- `username_length`'s 3..30 by construction; a taken name gets an id-derived suffix, and a unique
-- violation that still gets through falls back to the id alone. The avatar column gets the same
-- `avatar_url`-then-`picture` choice and the same two filters (#106, #207) the trigger applies, so a
-- backfilled row cannot fail `profiles_avatar_url_len` or store a `javascript:` URL. `is_public` is
-- written explicitly as false, matching the trigger; it happens to equal the column default.
--
-- A row that exists but carries `deleted_at` is NOT a gap and is left alone: the person has a profile,
-- it is just soft-deleted, and resurrecting it is a product decision, not this migration's.
--
-- IDEMPOTENT BY CONSTRUCTION, and that matters because this runs on every fresh chain as well as on
-- Dev. It selects only users with no profile row, re-checks the name for each one, and inserts with
-- `ON CONFLICT (id) DO NOTHING`; a second run on a repaired database inserts nothing and returns 0.
-- The test file asserts that by calling it twice.
--
-- WHY A FUNCTION AND NOT A BARE DO BLOCK. A DO block cannot be re-run or tested, and this may be
-- needed again - a stack restored from an older backup has the same gap. It is a maintenance
-- function, not an RPC: EXECUTE is revoked from PUBLIC, anon and authenticated, so the only caller is
-- the migration itself or an operator with the migration role.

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

-- Not an RPC. The migration role can still call it, because it owns the function.
REVOKE ALL ON FUNCTION public.backfill_missing_profiles() FROM PUBLIC, anon, authenticated;

-- Run it once here, and say what it did in the migration log rather than silently.
DO $$
DECLARE
  v_n integer;
BEGIN
  v_n := public.backfill_missing_profiles();
  RAISE NOTICE 'backfill_missing_profiles: inserted % profile row(s)', v_n;
END $$;
