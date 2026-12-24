-- [DB] Behavioural tests for #555: the three profile text columns are bounded at the column.
--
-- The assessment in the issue found the bounds only in the browser (`lib/validations.ts` and, since
-- #551, `maxLength`), and a direct PostgREST write able to store any length. This file covers the
-- migration that moves the bound into the schema and clamps the two writers that take text from
-- outside the app's control.
--
-- What it asserts, in order:
--   1. the three constraints exist, are CHECKs, carry the app's own numbers, and are validated;
--   2. what each one refuses - one character over the bound - with SQLSTATE 23514 and the
--      constraint's own name in the error, not a neighbour's;
--   3. what each one accepts: exactly at the bound, NULL, and the empty string. NULL is not
--      decoration: `delete_my_account` sets `display_name = NULL`;
--   4. `handle_new_user` clamps instead of failing: a signup whose metadata carries a 150-character
--      name stores 100 and 50, and the INSERT INTO auth.users succeeds. Without the clamp the
--      trigger would raise check_violation inside a handler that catches only unique_violation,
--      turning a long name into a failed signup;
--   5. `backfill_missing_profiles` clamps the same way for a user whose row is missing;
--   6. the property rather than the strings: over a matrix of lengths, whatever the trigger writes is
--      accepted by the constraints, so the writers and the bounds cannot drift apart.
--
-- Everything runs inside a transaction that rolls back, so the file leaves no rows behind.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/profile_length_checks.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job.

\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

-- Write one column and report what happened: 'ok', or the SQLSTATE the write raised.
--
-- #555 review: the row count is asserted, not assumed. A missing fixture row makes the UPDATE match
-- nothing, raise nothing and return 'ok', so an "is accepted" assertion would stay green with no row
-- touched - the exact way a guard proves nothing. The UPDATE runs inside its own block so a refusal
-- still returns its SQLSTATE, and the row-count check sits outside that handler so it raises rather
-- than being swallowed by it.
CREATE FUNCTION pg_temp.set_field(p_id uuid, p_field text, p_value text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_rows integer;
BEGIN
  BEGIN
    EXECUTE format('UPDATE public.profiles SET %I = $1 WHERE id = $2', p_field)
      USING p_value, p_id;
  EXCEPTION WHEN others THEN
    RETURN SQLSTATE;
  END;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'FAILED: writing % on % touched % row(s), not 1 - the fixture row is missing, so this assertion would prove nothing', p_field, p_id, v_rows;
  END IF;

  RETURN 'ok';
END $$;

CREATE FUNCTION pg_temp.uid(p_n integer) RETURNS uuid
LANGUAGE sql IMMUTABLE AS $$
  SELECT ('e5550000-0000-0000-0000-0000000000' || lpad(p_n::text, 2, '0'))::uuid;
$$;

-- Fixtures: 40 users, so every id below has a profile row to write to. `handle_new_user` creates it.
INSERT INTO auth.users (id, email, raw_user_meta_data)
SELECT pg_temp.uid(i), 'len_seed_' || i || '@example.test',
       jsonb_build_object('username', 'len_seed_' || i)
FROM generate_series(1, 40) AS i
ON CONFLICT (id) DO NOTHING;

-- ── 1. Shape ──────────────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE
  v_name text;
  v_bound text;
  v_def text;
  v_ok boolean;
BEGIN
  FOR v_name, v_bound IN
    SELECT * FROM (VALUES
      ('profiles_display_name_len', '50'),
      ('profiles_full_name_len',    '100'),
      ('profiles_bio_len',          '250')
    ) AS t(name, bound)
  LOOP
    SELECT pg_get_constraintdef(oid), contype = 'c' AND convalidated
      INTO v_def, v_ok
    FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass AND conname = v_name;

    PERFORM pg_temp.check(v_ok IS TRUE,
      format('%s exists on profiles as a validated CHECK (found %s)', v_name, coalesce(v_def, 'nothing')));
    PERFORM pg_temp.check(v_def LIKE '%' || v_bound || '%',
      format('%s carries the app''s own bound, %s (%s)', v_name, v_bound, coalesce(v_def, 'missing')));
    PERFORM pg_temp.check(v_def LIKE '%IS NULL%',
      format('%s tolerates NULL, which delete_my_account writes (%s)', v_name, coalesce(v_def, 'missing')));
  END LOOP;
END $$;

-- ── 2. What each one refuses ─────────────────────────────────────────────────────────────────────
SELECT pg_temp.check(pg_temp.set_field(pg_temp.uid(1), 'display_name', repeat('d', 51)) = '23514',
  'a 51-character display_name is refused (got ' || pg_temp.set_field(pg_temp.uid(1), 'display_name', repeat('d', 51)) || ')');

SELECT pg_temp.check(pg_temp.set_field(pg_temp.uid(2), 'full_name', repeat('f', 101)) = '23514',
  'a 101-character full_name is refused (got ' || pg_temp.set_field(pg_temp.uid(2), 'full_name', repeat('f', 101)) || ')');

SELECT pg_temp.check(pg_temp.set_field(pg_temp.uid(3), 'bio', repeat('b', 251)) = '23514',
  'a 251-character bio is refused (got ' || pg_temp.set_field(pg_temp.uid(3), 'bio', repeat('b', 251)) || ')');

-- The refusal names the constraint, so a failure here is this rule and not another one.
DO $$
DECLARE
  v_msg text;
  v_field text;
  v_name text;
BEGIN
  FOR v_field, v_name IN
    SELECT * FROM (VALUES
      ('display_name', 'profiles_display_name_len'),
      ('full_name',    'profiles_full_name_len'),
      ('bio',          'profiles_bio_len')
    ) AS t(field, name)
  LOOP
    BEGIN
      EXECUTE format('UPDATE public.profiles SET %I = $1 WHERE id = $2', v_field)
        USING repeat('x', 400), pg_temp.uid(9);
      v_msg := 'no error';
    EXCEPTION WHEN others THEN
      v_msg := SQLERRM;
    END;
    PERFORM pg_temp.check(v_msg LIKE '%' || v_name || '%',
      format('the refusal of an over-long %s names %s (got %s)', v_field, v_name, v_msg));
  END LOOP;
END $$;

-- ── 3. What each one accepts ─────────────────────────────────────────────────────────────────────
SELECT pg_temp.check(pg_temp.set_field(pg_temp.uid(10), 'display_name', repeat('d', 50)) = 'ok',
  'exactly 50 characters is accepted, so the bound did not move by one');

SELECT pg_temp.check(pg_temp.set_field(pg_temp.uid(11), 'full_name', repeat('f', 100)) = 'ok',
  'exactly 100 characters is accepted');

SELECT pg_temp.check(pg_temp.set_field(pg_temp.uid(12), 'bio', repeat('b', 250)) = 'ok',
  'exactly 250 characters is accepted');

SELECT pg_temp.check(pg_temp.set_field(pg_temp.uid(13), 'display_name', NULL) = 'ok',
  'a NULL display_name is accepted, which is what delete_my_account writes');

SELECT pg_temp.check(pg_temp.set_field(pg_temp.uid(14), 'bio', '') = 'ok',
  'an empty bio is accepted; 25 of the 33 Dev bios are empty strings');

-- ── 4. The trigger clamps rather than failing the signup ─────────────────────────────────────────
DO $$
DECLARE
  v_long uuid := pg_temp.uid(20);
  v_edge uuid := pg_temp.uid(21);
  v_row record;
BEGIN
  DELETE FROM public.profiles WHERE id IN (v_long, v_edge);
  DELETE FROM auth.users WHERE id IN (v_long, v_edge);

  -- 150 characters in metadata: the row must land, shortened, and the signup must not fail.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_long, 'len_long@example.test',
          jsonb_build_object('username', 'len_long', 'full_name', repeat('n', 150)));

  SELECT char_length(full_name) AS fl, char_length(display_name) AS dl
    INTO v_row
  FROM public.profiles WHERE id = v_long;

  PERFORM pg_temp.check(v_row.fl = 100,
    format('a 150-character metadata name is stored at 100, not refused (got %s)', coalesce(v_row.fl::text, 'no row')));
  PERFORM pg_temp.check(v_row.dl = 50,
    format('and the display_name derived from it is stored at 50 (got %s)', coalesce(v_row.dl::text, 'no row')));

  -- 60 characters: inside full_name's bound, over display_name's, so the two clamps are distinct.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_edge, 'len_edge@example.test',
          jsonb_build_object('username', 'len_edge', 'full_name', repeat('m', 60)));

  SELECT char_length(full_name) AS fl, char_length(display_name) AS dl
    INTO v_row
  FROM public.profiles WHERE id = v_edge;

  PERFORM pg_temp.check(v_row.fl = 60,
    format('a 60-character name is untouched in full_name (got %s)', coalesce(v_row.fl::text, 'no row')));
  PERFORM pg_temp.check(v_row.dl = 50,
    format('and is cut to 50 in display_name (got %s)', coalesce(v_row.dl::text, 'no row')));
END $$;

-- ── 5. The backfill clamps the same way ──────────────────────────────────────────────────────────
DO $$
DECLARE
  v_id uuid := pg_temp.uid(22);
  v_row record;
BEGIN
  DELETE FROM public.profiles WHERE id = v_id;
  DELETE FROM auth.users WHERE id = v_id;

  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_id, 'len_backfill@example.test',
          jsonb_build_object('username', 'len_back', 'full_name', repeat('p', 150)));

  -- The gap the backfill exists for: a user without a profile row.
  DELETE FROM public.profiles WHERE id = v_id;

  PERFORM public.backfill_missing_profiles();

  SELECT char_length(full_name) AS fl, char_length(display_name) AS dl
    INTO v_row
  FROM public.profiles WHERE id = v_id;

  PERFORM pg_temp.check(v_row.fl = 100 AND v_row.dl = 50,
    format('the backfill writes 100 and 50 for the same input (got %s and %s)',
           coalesce(v_row.fl::text, 'no row'), coalesce(v_row.dl::text, 'no row')));
END $$;

-- ── 6. The property: no writer can produce a value the column refuses ───────────────────────────
DO $$
DECLARE
  v_lengths integer[] := ARRAY[0, 1, 49, 50, 51, 99, 100, 101, 249, 250, 251, 400];
  i integer := 0;
  v_len integer;
  v_id uuid;
  v_row record;
BEGIN
  FOREACH v_len IN ARRAY v_lengths LOOP
    i := i + 1;
    v_id := pg_temp.uid(30 + i);
    DELETE FROM public.profiles WHERE id = v_id;
    DELETE FROM auth.users WHERE id = v_id;

    INSERT INTO auth.users (id, email, raw_user_meta_data)
    VALUES (v_id, 'len_matrix_' || v_len || '@example.test',
            jsonb_build_object('username', 'len_mx_' || v_len, 'full_name', repeat('q', v_len)));

    SELECT char_length(full_name) AS fl, char_length(display_name) AS dl
      INTO v_row
    FROM public.profiles WHERE id = v_id;

    PERFORM pg_temp.check(v_row.fl <= 100 AND v_row.dl <= 50,
      format('a %s-character metadata name is stored inside both bounds (%s, %s)',
             v_len, coalesce(v_row.fl::text, 'no row'), coalesce(v_row.dl::text, 'no row')));
  END LOOP;
END $$;

ROLLBACK;
