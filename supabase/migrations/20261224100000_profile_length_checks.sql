-- [DB] #555: the three profile text columns get the bounds the app already applies in the browser.
--
-- WHAT IS TRUE TODAY. `public.profiles.display_name`, `full_name` and `bio` are plain `text` with no
-- length CHECK. `username` has one (`username_length`, 3..30) and `avatar_url` has two
-- (`profiles_avatar_url_len`, the host shape). The only bounds on the other three live in the client:
-- `lib/validations.ts` (`profileEditSchema`: display_name 50, full_name 100, bio 250) and, since #551,
-- `maxLength` on the inputs. Both run in the browser. The save is a plain PostgREST `PATCH`
-- authorised by `profiles_update_own`, so anything holding a session and the anon key writes any
-- length it likes, and `profiles_insert_own` does the same for an insert.
--
-- THE AUDIT, before proposing anything. Dev Copy, read-only, lengths and counts only: 33 profiles,
-- max lengths display_name 22, username 25, full_name 21, bio 117, zero rows over 50/30/100/250 and
-- none under a lower bound. So the constraints validate cleanly today, which is the reason to have
-- checked before writing them rather than after.
--
-- THE AUTHORITY. A Dev-only schema migration under the standing Dev delegation: Mustafa's instruction
-- to follow LEAD, and LEAD's written decision in the Coordination issue that a Dev migration may go
-- ahead after backup, review and CI. This file is schema-only. It writes no row, updates no row and
-- deletes no row: all 33 Dev profiles already satisfy every bound, so VALIDATE has nothing to modify
-- and the deployment touches no user data. Anything that would need a row changed is out of scope
-- here and needs Mustafa's direct agreement, whatever the delegation says.
--
-- EVERY WRITER, AND WHAT EACH ONE SEES AFTERWARDS.
--   1. `handle_new_user` (the signup trigger): clamps `full_name` to 100 and `display_name` to 50 in
--      this file, exactly as it already clamps `username` to 30. Without the clamp, a signup whose
--      metadata carries a longer name would raise check_violation inside a handler that catches only
--      unique_violation, aborting the INSERT INTO auth.users - a failed signup, not a shortened name.
--   2. `backfill_missing_profiles`: the same two clamps, for the same reason: a check_violation there
--      aborts the whole loop rather than one row.
--   3. `delete_my_account`: nothing. It sets `display_name = NULL`, `full_name = ''`, `bio = ''` and a
--      20-character username, and every constraint below tolerates NULL.
--   4. The app's own save (`hooks/use-profile-edit.ts`): nothing. `profileEditSchema` is already
--      stricter than the column, so a value the form accepts is never refused here.
--   5. A direct PostgREST write over the limit: `23514` instead of a silently stored value. That is
--      the point of the file.
--   6. Service role and migrations: the constraint applies to them too, which is what makes it a
--      property of the column rather than of a code path.
--
-- ORDER INSIDE THE FILE. The two writers are replaced first, then the constraints are added. Both run
-- in one transaction, so there is never a moment where a CHECK is in force over a writer that could
-- violate it. `NOT VALID` then `VALIDATE` keeps the validating scan a separate, named step instead of
-- holding the lock through one statement, and it makes the validation result readable on its own.
--
-- WHAT THIS DOES NOT DO. No backfill, no UPDATE, no change to `username`'s rules, no RLS change, no
-- new function. A row already stored outside a bound cannot exist (the audit found none), and if one
-- ever did, `VALIDATE` would fail loudly rather than truncate it.
--
-- ROLLBACK. Drop the three constraints and re-apply the previous definitions of the two functions from
-- `20261221180000_username_normalise` and `20261221185000_backfill_username_normalise`, which are the
-- bodies this file copies. No data is involved either way.

-- ── The writers, clamped before the constraint exists ────────────────────────────────────────────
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
  v_id_tail  text := substr(replace(new.id::text, '-', ''), 1, 6);
BEGIN
  -- #382: whichever source this signup has, the value goes through the alphabet before it is stored.
  -- Metadata first, then the email's local part - and `first.last+tag@` now becomes `first_last_tag`
  -- instead of the dotted, plussed name the app's own rules refuse.
  v_username := public.username_normalize(COALESCE(
    NULLIF(btrim(new.raw_user_meta_data->>'username'), ''),
    NULLIF(split_part(COALESCE(new.email, ''), '@', 1), ''),
    ''
  ));

  -- profiles.username carries CHECK (char_length(username) BETWEEN 3 AND 30), and the handler below
  -- only catches unique_violation. So every value this function can write is kept inside that range
  -- here: a check_violation would abort the INSERT INTO auth.users that fired this trigger, turning
  -- a long or short name into a failed signup.
  v_username := left(v_username, 30);

  -- #382: a normalised value that is still too short - an all-symbol or all-non-ASCII local part - gets
  -- a system name rather than padding. Deliberately not derived from the email, so it cannot leak an
  -- address, and readable rather than a row of underscores.
  IF char_length(v_username) < 3 THEN
    v_username := 'user_' || substr(replace(new.id::text, '-', ''), 1, 8);
  END IF;

  v_full_name := COALESCE(new.raw_user_meta_data->>'full_name', '');
  v_display := COALESCE(
    new.raw_user_meta_data->>'full_name',
    NULLIF(split_part(COALESCE(new.email, ''), '@', 1), ''),
    v_username
  );

  -- #555: the column now bounds these two, and this trigger is the writer that takes text from
  -- outside the app's control (`raw_user_meta_data`). A check_violation raised here aborts the
  -- INSERT INTO auth.users that fired it, and the handler below only catches unique_violation, so
  -- an over-length name has to be cut before the INSERT rather than refused by it. The bounds are
  -- the app's own (`lib/validations.ts`: display_name 50, full_name 100), so a name the form would
  -- accept is never shortened here.
  v_full_name := left(v_full_name, 100);
  v_display   := left(v_display, 50);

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
  -- suffixed value is inside the CHECK as well - including when the base was already 30 characters,
  -- which is the case the longest input reaches and the suite pins.
  IF EXISTS (SELECT 1 FROM public.profiles p WHERE lower(p.username) = lower(v_username)) THEN
    v_username := left(v_username, 23) || '_' || v_id_tail;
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

REVOKE ALL ON FUNCTION public.handle_new_user() FROM anon;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM authenticated;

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

    -- #555: the same two bounds the trigger applies, for the same reason - a check_violation here
    -- aborts the whole loop rather than one row. The app's own limits (display_name 50, full_name
    -- 100), so a value the form would accept is never shortened.
    v_full_name := left(v_full_name, 100);
    v_display   := left(v_display, 50);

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

-- ── The bounds themselves ────────────────────────────────────────────────────────────────────────
-- The numbers are the app's own, from `lib/validations.ts`, so the database and the form agree rather
-- than the database being stricter and refusing a value the form offered. All three are NULL-tolerant
-- because `delete_my_account` writes NULL and an empty string is a legitimate value.
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_display_name_len
    CHECK (display_name IS NULL OR char_length(display_name) <= 50) NOT VALID,
  ADD CONSTRAINT profiles_full_name_len
    CHECK (full_name IS NULL OR char_length(full_name) <= 100) NOT VALID,
  ADD CONSTRAINT profiles_bio_len
    CHECK (bio IS NULL OR char_length(bio) <= 250) NOT VALID;

COMMENT ON CONSTRAINT profiles_display_name_len ON public.profiles IS
  '#555: display_name is at most 50 characters, matching profileEditSchema in lib/validations.ts. NULL is allowed because delete_my_account sets it.';
COMMENT ON CONSTRAINT profiles_full_name_len ON public.profiles IS
  '#555: full_name is at most 100 characters, matching profileEditSchema. NULL and the empty string are both allowed.';
COMMENT ON CONSTRAINT profiles_bio_len ON public.profiles IS
  '#555: bio is at most 250 characters, matching profileEditSchema. NULL and the empty string are both allowed.';

-- Separate statements so the validating scan is its own step in the log: with the audit above it is
-- 33 rows and instant, and if it ever is not, the failure names the constraint.
ALTER TABLE public.profiles VALIDATE CONSTRAINT profiles_display_name_len;
ALTER TABLE public.profiles VALIDATE CONSTRAINT profiles_full_name_len;
ALTER TABLE public.profiles VALIDATE CONSTRAINT profiles_bio_len;
