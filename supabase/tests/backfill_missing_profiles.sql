-- [DB] Behavioural tests for #64: the profile rows that predate the trigger get filled in, once.
--
-- The gap: `on_auth_user_created` only fires on INSERT into `auth.users`, so the users created before
-- the trigger existed never got a `profiles` row. `hooks/use-profile.ts` fetches with `.single()`, so
-- for them the profile page shows "Profile Not Found" and nothing in the product can repair it.
--
-- What this file asserts:
--   1. a gap gets a row, and it is the row `handle_new_user()` would have written - the same metadata
--      username, the same fallbacks, the same clamping, the same id-derived suffix on a collision, the
--      same avatar filtering;
--   2. every value it writes is inside `username_length` (3..30) and unique case-insensitively;
--   3. `is_public` is false, so a backfilled row is not globally visible;
--   4. existing rows are not touched - username, display name, bio and visibility survive;
--   5. it is idempotent: a second call inserts nothing and returns 0;
--   6. it is not an RPC: neither `anon` nor `authenticated` may execute it.
--
-- The gaps are made the way Dev has them: insert the auth user (the trigger creates a profile), then
-- delete that profile row, which leaves exactly the state the eight Dev users are in.
--
-- Proven able to bite, by breaking the function and watching this file fail (each mutation's own
-- message in quotes):
--   * collision suffix removed -> "a taken metadata username gets the id-derived suffix" (got the
--     trigger's unique-violation fallback, user_<id>);
--   * 3..30 clamping removed -> the whole run aborts on `username_length`, because a check_violation
--     is not something the loop catches;
--   * avatar scheme filter removed -> "a picture with a non-http scheme is dropped" (got
--     javascript:alert(1));
--   * avatar 2048 cap removed -> aborts on `profiles_avatar_url_len`, the same way the CHECK bites;
--   * a blanket `UPDATE profiles SET is_public = false` added -> "and its visibility, which the
--     backfill must not overwrite".
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/backfill_missing_profiles.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job.

\set ON_ERROR_STOP on
BEGIN;

-- Fixtures -----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('taken_owner',  'a0000000-0000-4000-8000-000000000001'),  -- holds 'taken_name'
  ('u_meta',       'a0000000-0000-4000-8000-000000000002'),  -- metadata username, free
  ('u_collide',    'a0000000-0000-4000-8000-000000000003'),  -- metadata username, already taken
  ('u_email',      'a0000000-0000-4000-8000-000000000004'),  -- no metadata, email local part
  ('u_short',      'a0000000-0000-4000-8000-000000000005'),  -- email local part under 3
  ('u_long',       'a0000000-0000-4000-8000-000000000006'),  -- email local part over 30
  ('u_dirty',      'a0000000-0000-4000-8000-000000000007'),  -- email local part with dots and a plus
  ('u_bare',       'a0000000-0000-4000-8000-000000000008'),  -- no metadata and no email
  ('u_parity',     'a0000000-0000-4000-8000-000000000009'),  -- for the parity check against the trigger
  ('u_existing',   'a0000000-0000-4000-8000-00000000000a'),  -- has a row that must not be touched
  ('u_avatar_ok',  'a0000000-0000-4000-8000-00000000000b'),  -- avatar_url wins over picture
  ('u_avatar_bad', 'a0000000-0000-4000-8000-00000000000c'),  -- non-http scheme is dropped
  ('u_avatar_long','a0000000-0000-4000-8000-00000000000d');  -- over 2048 characters is dropped

DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids);
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids);

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES
  ((SELECT v FROM t_ids WHERE k='taken_owner'), 'taken_owner@example.test', '{"username":"taken_name"}'),
  ((SELECT v FROM t_ids WHERE k='u_meta'),      'meta@example.test',        '{"username":"fresh_meta","full_name":"Fresh Meta"}'),
  ((SELECT v FROM t_ids WHERE k='u_collide'),   'collide@example.test',     '{"username":"taken_name"}'),
  ((SELECT v FROM t_ids WHERE k='u_email'),     'someone@example.test',     '{}'),
  ((SELECT v FROM t_ids WHERE k='u_short'),     'ab@example.test',          '{}'),
  ((SELECT v FROM t_ids WHERE k='u_long'),      'this_local_part_is_far_too_long_for_a_username@example.test', '{}'),
  ((SELECT v FROM t_ids WHERE k='u_dirty'),     'first.last+tag@example.test', '{}'),
  ((SELECT v FROM t_ids WHERE k='u_bare'),      NULL,                       '{}'),
  ((SELECT v FROM t_ids WHERE k='u_parity'),    'parity@example.test',      '{"username":"parity_name"}'),
  ((SELECT v FROM t_ids WHERE k='u_existing'),  'existing@example.test',    '{"username":"existing_name"}'),
  ((SELECT v FROM t_ids WHERE k='u_avatar_ok'), 'avatar_ok@example.test',
     '{"username":"avatar_ok","avatar_url":"https://lh3.googleusercontent.com/a.png","picture":"https://lh3.googleusercontent.com/b.png"}'),
  ((SELECT v FROM t_ids WHERE k='u_avatar_bad'),'avatar_bad@example.test',
     '{"username":"avatar_bad","picture":"javascript:alert(1)"}'),
  ((SELECT v FROM t_ids WHERE k='u_avatar_long'),'avatar_long@example.test',
     jsonb_build_object('username','avatar_long','picture','https://lh3.googleusercontent.com/' || repeat('a', 3000)));

-- The trigger created a row for every one of those. Give the keeper a visible shape first, then delete
-- the rest to make the gaps.
UPDATE public.profiles
   SET display_name = 'Kept Name', bio = 'kept bio', is_public = true
 WHERE id = (SELECT v FROM t_ids WHERE k='u_existing');

DELETE FROM public.profiles
 WHERE id IN (SELECT v FROM t_ids WHERE k NOT IN ('u_existing', 'taken_owner'));

-- The collision owner keeps its row: that is what makes 'taken_name' taken.
UPDATE public.profiles SET username = 'taken_name' WHERE id = (SELECT v FROM t_ids WHERE k='taken_owner');

-- Helpers -----------------------------------------------------------------------------------------
CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

-- Reads a profile whatever the caller's role is.
CREATE FUNCTION pg_temp.uname(p_id uuid) RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', pg_temp AS $$
  SELECT username FROM public.profiles WHERE id = p_id;
$$;

CREATE FUNCTION pg_temp.uavatar(p_id uuid) RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', pg_temp AS $$
  SELECT avatar_url FROM public.profiles WHERE id = p_id;
$$;

CREATE FUNCTION pg_temp.rows_for(p_ids uuid[]) RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', pg_temp AS $$
  SELECT count(*)::integer FROM public.profiles WHERE id = ANY(p_ids);
$$;

-- 1. the backfill runs and fills exactly the gaps ---------------------------------------------------
DO $$
DECLARE
  v_gaps uuid[] := ARRAY(SELECT v FROM t_ids WHERE k NOT IN ('u_existing', 'taken_owner'));
  v_before integer;
  v_inserted integer;
  v_after integer;
BEGIN
  SELECT pg_temp.rows_for(v_gaps) INTO v_before;
  PERFORM pg_temp.check(v_before = 0,
    'the fixture really has no profile rows for the gaps (found ' || v_before || ')');

  v_inserted := public.backfill_missing_profiles();
  SELECT pg_temp.rows_for(v_gaps) INTO v_after;

  PERFORM pg_temp.check(v_after = array_length(v_gaps, 1),
    'every gap now has a profile row (' || v_after || ' of ' || array_length(v_gaps, 1) || ')');
  PERFORM pg_temp.check(v_inserted >= array_length(v_gaps, 1),
    'the function reports at least the rows it filled (reported ' || v_inserted || ')');
END $$;

-- 2. the rows look like the trigger's rows ----------------------------------------------------------
DO $$
DECLARE
  v_meta    text := pg_temp.uname((SELECT v FROM t_ids WHERE k='u_meta'));
  v_collide text := pg_temp.uname((SELECT v FROM t_ids WHERE k='u_collide'));
  v_email   text := pg_temp.uname((SELECT v FROM t_ids WHERE k='u_email'));
  v_short   text := pg_temp.uname((SELECT v FROM t_ids WHERE k='u_short'));
  v_long    text := pg_temp.uname((SELECT v FROM t_ids WHERE k='u_long'));
  v_dirty   text := pg_temp.uname((SELECT v FROM t_ids WHERE k='u_dirty'));
  v_bare    text := pg_temp.uname((SELECT v FROM t_ids WHERE k='u_bare'));
  v_collide_id uuid := (SELECT v FROM t_ids WHERE k='u_collide');
  v_suffix  text;
BEGIN
  PERFORM pg_temp.check(v_meta = 'fresh_meta',
    'a free metadata username is used as it is (got ' || coalesce(v_meta,'nothing') || ')');

  v_suffix := substr(replace(v_collide_id::text, '-', ''), 1, 6);
  PERFORM pg_temp.check(v_collide = 'taken_name_' || v_suffix,
    'a taken metadata username gets the id-derived suffix, the same shape the trigger writes (got '
    || coalesce(v_collide,'nothing') || ')');

  PERFORM pg_temp.check(v_email = 'someone',
    'with no metadata the email local part is used (got ' || coalesce(v_email,'nothing') || ')');

  PERFORM pg_temp.check(v_short ~ '^user_[0-9a-f]{8}(_[0-9a-f]{6})?$',
    'a two-character email prefix takes the system fallback, user_ plus eight hex digits (got '
    || coalesce(v_short,'nothing') || ')');

  PERFORM pg_temp.check(char_length(v_long) <= 30,
    'a long email prefix is clamped to 30 (got '
    || coalesce(char_length(v_long)::text,'nothing') || ' characters)');

  PERFORM pg_temp.check(v_dirty = 'first_last_tag',
    'a dotted, plussed local part is normalised the way the trigger normalises it (got '
    || coalesce(v_dirty,'nothing') || ')');

  -- The fallback is derived from the id, and this fixture's ids share a prefix, so a second row can
  -- take the collision suffix on top of it: user_<8 hex> or user_<8 hex>_<6 hex>, both inside 3..30.
  PERFORM pg_temp.check(v_bare ~ '^user_[0-9a-f]{8}(_[0-9a-f]{6})?$',
    'a user with no metadata and no email gets the system fallback, user_ plus eight hex digits, with '
    || 'the collision suffix if that name is already taken (got ' || coalesce(v_bare,'nothing') || ')');
END $$;

-- 2b. the avatar column is filled the way the trigger fills it ---------------------------------------
DO $$
DECLARE
  v_ok   text := pg_temp.uavatar((SELECT v FROM t_ids WHERE k='u_avatar_ok'));
  v_bad  text := pg_temp.uavatar((SELECT v FROM t_ids WHERE k='u_avatar_bad'));
  v_long text := pg_temp.uavatar((SELECT v FROM t_ids WHERE k='u_avatar_long'));
BEGIN
  PERFORM pg_temp.check(v_ok = 'https://lh3.googleusercontent.com/a.png',
    'avatar_url wins over picture, the same precedence the trigger uses (got '
    || coalesce(v_ok,'nothing') || ')');
  PERFORM pg_temp.check(v_bad IS NULL,
    'a picture with a non-http scheme is dropped rather than stored (got '
    || coalesce(v_bad,'nothing') || ')');
  PERFORM pg_temp.check(v_long IS NULL,
    'a picture over 2048 characters is dropped rather than truncated (got '
    || coalesce(char_length(v_long)::text,'nothing') || ' characters)');
END $$;

-- 3. constraints hold across every backfilled row ----------------------------------------------------
DO $$
DECLARE
  v_bad_len  integer;
  v_dupes    integer;
  v_public   integer;
BEGIN
  SELECT count(*) INTO v_bad_len
  FROM public.profiles
  WHERE id IN (SELECT v FROM t_ids)
    AND (char_length(username) < 3 OR char_length(username) > 30);
  PERFORM pg_temp.check(v_bad_len = 0,
    'every username is inside 3..30 (violations: ' || v_bad_len || ')');

  SELECT count(*) INTO v_dupes
  FROM (
    SELECT lower(username) FROM public.profiles WHERE id IN (SELECT v FROM t_ids)
    GROUP BY 1 HAVING count(*) > 1
  ) d;
  PERFORM pg_temp.check(v_dupes = 0,
    'no two usernames collide case-insensitively (collisions: ' || v_dupes || ')');

  SELECT count(*) INTO v_public
  FROM public.profiles
  WHERE id IN (SELECT v FROM t_ids WHERE k <> 'u_existing')
    AND is_public IS NOT FALSE;
  PERFORM pg_temp.check(v_public = 0,
    'every backfilled row is is_public = false (wrong: ' || v_public || ')');
END $$;

-- 4. existing rows are not touched --------------------------------------------------------------------
DO $$
DECLARE
  v_id uuid := (SELECT v FROM t_ids WHERE k='u_existing');
  r record;
BEGIN
  SELECT username, display_name, bio, is_public INTO r FROM public.profiles WHERE id = v_id;
  PERFORM pg_temp.check(r.username = 'existing_name',
    'an existing row keeps its username (got ' || coalesce(r.username,'nothing') || ')');
  PERFORM pg_temp.check(r.display_name = 'Kept Name',
    'and its display name (got ' || coalesce(r.display_name,'nothing') || ')');
  PERFORM pg_temp.check(r.bio = 'kept bio',
    'and its bio (got ' || coalesce(r.bio,'nothing') || ')');
  PERFORM pg_temp.check(r.is_public IS TRUE,
    'and its visibility, which the backfill must not overwrite');
END $$;

-- 5. idempotent: a second run inserts nothing ---------------------------------------------------------
DO $$
DECLARE
  v_second integer;
  v_count_before integer;
  v_count_after integer;
BEGIN
  SELECT count(*) INTO v_count_before FROM public.profiles;
  v_second := public.backfill_missing_profiles();
  SELECT count(*) INTO v_count_after FROM public.profiles;

  PERFORM pg_temp.check(v_second = 0,
    'a second call inserts nothing and says so (returned ' || v_second || ')');
  PERFORM pg_temp.check(v_count_after = v_count_before,
    'and the table is unchanged by it (' || v_count_before || ' -> ' || v_count_after || ')');
END $$;

-- 6. parity with the trigger, and it is not an RPC ----------------------------------------------------
DO $$
DECLARE
  v_parity_id uuid := (SELECT v FROM t_ids WHERE k='u_parity');
  v_from_trigger text;
  v_from_backfill text;
  v_prev text := current_setting('role');
BEGIN
  -- The trigger made this row at insert time; that is the answer the backfill has to reproduce.
  SELECT username INTO v_from_trigger FROM public.profiles WHERE id = v_parity_id;
  PERFORM pg_temp.check(v_from_trigger = 'parity_name',
    'the trigger wrote parity_name for that metadata (got '
    || coalesce(v_from_trigger,'nothing') || ')');

  DELETE FROM public.profiles WHERE id = v_parity_id;
  PERFORM public.backfill_missing_profiles();
  SELECT username INTO v_from_backfill FROM public.profiles WHERE id = v_parity_id;

  PERFORM pg_temp.check(v_from_backfill = v_from_trigger,
    'the backfill writes the same username the trigger would ('
    || coalesce(v_from_backfill,'nothing') || ' vs ' || coalesce(v_from_trigger,'nothing') || ')');

  PERFORM set_config('role', 'authenticated', true);
  BEGIN
    PERFORM public.backfill_missing_profiles();
    PERFORM pg_temp.check(false, 'authenticated must not be able to execute the backfill');
  EXCEPTION WHEN insufficient_privilege THEN
    PERFORM set_config('role', v_prev, true);
    PERFORM pg_temp.check(true, 'authenticated cannot execute the backfill');
  END;

  PERFORM set_config('role', 'anon', true);
  BEGIN
    PERFORM public.backfill_missing_profiles();
    PERFORM pg_temp.check(false, 'anon must not be able to execute the backfill');
  EXCEPTION WHEN insufficient_privilege THEN
    PERFORM set_config('role', v_prev, true);
    PERFORM pg_temp.check(true, 'anon cannot execute the backfill');
  END;

  PERFORM set_config('role', v_prev, true);
END $$;

ROLLBACK;
