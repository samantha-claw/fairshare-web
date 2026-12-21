-- [DB] #382: the signup trigger stops writing usernames the app's own rules reject.
--
-- THE BUG, WHICH STANDS ON ITS OWN. `handle_new_user()` took the email's local part verbatim when the
-- metadata carried no username, so `first.last+tag@example.com` became the username `first.last+tag`:
-- a dot and a plus, neither of which is in the app's alphabet (`[a-z0-9_]`, `public.username_charset_ok`
-- from #387), and a name the app would refuse if anyone typed it into the form. Those accounts already
-- hold a username outside the app's rules today; nothing surfaced it because nothing enforced the
-- alphabet at the column. This migration fixes the writer, and it does so whether or not the column
-- ever gets a charset CHECK - which is why it is its own PR and does not carry one.
--
-- WHAT IT DOES. A new immutable helper, `public.username_normalize(text)`, applies the alphabet:
--
--   * lower-cased, because `profiles_username_ci_idx` is on `lower(username)` and the app's alphabet is
--     lower-case only;
--   * every run of characters outside `[a-z0-9_]` becomes a single `_`, so `first.last+tag` becomes
--     `first_last_tag` rather than `first_last__tag`;
--   * leading and trailing `_` are trimmed, because a name that starts with the local part's separator
--     reads as a typo.
--
-- The trigger then applies it to whichever source it has - metadata username first, email local part
-- second - and keeps every value inside the existing `username_length` bound (3 to 30):
--
--   * a normalised value shorter than 3 characters falls back to `user_` plus the first eight hex
--     digits of the user's id. That is a deliberate system name, not a row of underscores: an entirely
--     non-ASCII local part (an Arabic or accented address) normalises to nothing, and `user_9f3c1a2b`
--     at least reads as something the system chose. It also deliberately does not fall back to the
--     email or any part of it, so a generated handle cannot leak an address.
--   * a value longer than 30 is cut to 30, as before.
--   * a name already taken keeps the suffix scheme that is already in this function and in the
--     backfill: the first 23 characters, `_`, and six hex digits of the id. 23 + 1 + 6 = 30, so a
--     suffixed name is inside the bound even when the base was already at it - the case that only
--     shows up on the longest possible input, so it is a test rather than a comment.
--
-- WHY ONE SOURCE AND NOT TWO. The alphabet is written once, in `username_charset_ok` (#387); this
-- helper writes the *replacement* rule, which is the same character class seen from the other side.
-- The suite pins the invariant that matters rather than the string: everything `username_normalize`
-- returns satisfies `username_charset_ok`, checked over the inputs that used to break - which is a
-- stronger statement than two regexes matching character for character.
--
-- WHAT THIS DOES NOT DO. It does not touch a stored row: no UPDATE, no backfill of existing profiles,
-- no rename. Accounts already holding a name outside the alphabet keep it until their owner decides
-- otherwise; this only stops the trigger creating more of them. It also does not add a CHECK to
-- `profiles.username` - that is the column half, it is the owner's decision, and it is not in this PR.

-- ── The normaliser ───────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.username_normalize(p_raw text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT btrim(
    regexp_replace(
      regexp_replace(lower(coalesce(p_raw, '')), '[^a-z0-9_]+', '_', 'g'),
      '^_+|_+$', '', 'g'
    ),
    '_'
  );
$function$;

COMMENT ON FUNCTION public.username_normalize(text) IS
  '#382: the writer-side rule for a generated username - lower-case, every run outside [a-z0-9_] becomes one underscore, edges trimmed. public.username_charset_ok() is the alphabet itself (#387); everything this returns satisfies it. Used by handle_new_user() so a signup never stores a name the app would refuse.';

REVOKE ALL ON FUNCTION public.username_normalize(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.username_normalize(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.username_normalize(text) TO service_role;

-- ── The trigger, with the normaliser in front of every source ────────────────────────────────────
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
