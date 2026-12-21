-- [DB] Behavioural tests for #382's writer half: the signup trigger stores a name the app's own rules
-- accept, whichever source it came from.
--
-- What it asserts, in order:
--   1. `username_normalize` produces a value inside the alphabet for every input that used to break -
--      dots, plus signs, mixed case, symbols, non-ASCII, leading and trailing separators - and the
--      invariant is checked against `username_charset_ok`, not against a second copy of the regex;
--   2. the trigger, driven through real `auth.users` inserts, stores those normalised names;
--   3. a local part that normalises to nothing gets a deliberate system name, not a row of
--      underscores and not anything derived from the email;
--   4. two accounts whose local parts normalise to the same base do not collide - the second gets the
--      existing id suffix - and that includes the longest possible base, where the suffix must not
--      push the value past 30 characters;
--   5. a too-short and a too-long local part both land inside 3..30.
--
-- WHAT THIS FILE CANNOT DO: prove the app's TypeScript alphabet agrees with `username_charset_ok`.
-- That is tests/username-alphabet-sql-parity.test.ts (#387).
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/username_normalise.sql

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

-- ── 1. The normaliser, and the invariant that matters ────────────────────────────────────────────
SELECT pg_temp.check(
  public.username_normalize('First.Last+tag') = 'first_last_tag',
  'mixed case, a dot and a plus become one underscore each run: ' || public.username_normalize('First.Last+tag'));

SELECT pg_temp.check(
  public.username_normalize('first..last') = 'first_last',
  'a run of separators collapses to a single underscore: ' || public.username_normalize('first..last'));

SELECT pg_temp.check(
  public.username_normalize('.leading_and_trailing.') = 'leading_and_trailing',
  'edges are trimmed: ' || public.username_normalize('.leading_and_trailing.'));

SELECT pg_temp.check(
  public.username_normalize('user+tag@') = 'user_tag',
  'a plus with a trailing separator leaves no trailing underscore: ' || public.username_normalize('user+tag@'));

SELECT pg_temp.check(
  public.username_normalize('محمد') = '',
  'a fully non-ASCII local part normalises to nothing, which the trigger then replaces');

SELECT pg_temp.check(
  public.username_normalize(NULL) = '',
  'NULL normalises to the empty string rather than NULL');

-- The invariant, over every input above: whatever comes out satisfies the alphabet that #387 owns.
SELECT pg_temp.check(
  (SELECT bool_and(public.username_charset_ok(normalized))
     FROM (VALUES
       (public.username_normalize('First.Last+tag')),
       (public.username_normalize('first..last')),
       (public.username_normalize('.leading_and_trailing.')),
       (public.username_normalize('user+tag@')),
       (public.username_normalize('OK_name')),
       (public.username_normalize('a-b-c'))
     ) AS t(normalized)
    WHERE normalized <> ''),
  'everything the normaliser returns satisfies public.username_charset_ok');

-- ── 2-5. The trigger, through real signups ───────────────────────────────────────────────────────
DO $$
DECLARE
  v_username text;
  v_len integer;
BEGIN
  -- a dotted, plussed local part with no metadata username
  INSERT INTO auth.users (id, email) VALUES ('d1000000-0000-4000-8000-000000000001', 'first.last+tag@example.test');
  SELECT username INTO v_username FROM public.profiles WHERE id = 'd1000000-0000-4000-8000-000000000001';
  PERFORM pg_temp.check(v_username = 'first_last_tag',
    format('a dotted, plussed signup is normalised, found %s', v_username));

  -- the same base, a different address: the second must not collide
  INSERT INTO auth.users (id, email) VALUES ('d1000000-0000-4000-8000-000000000002', 'firstlast+tag@example.test');
  SELECT username INTO v_username FROM public.profiles WHERE id = 'd1000000-0000-4000-8000-000000000002';
  PERFORM pg_temp.check(v_username = 'firstlast_tag',
    format('a different base is not suffixed, found %s', v_username));

  INSERT INTO auth.users (id, email) VALUES ('d1000000-0000-4000-8000-000000000003', 'first.last+tag2@example.test');
  SELECT username INTO v_username FROM public.profiles WHERE id = 'd1000000-0000-4000-8000-000000000003';
  PERFORM pg_temp.check(v_username = 'first_last_tag2',
    format('a distinct suffix in the local part keeps a distinct name, found %s', v_username));

  -- an exact collision after normalisation: same base, one already taken
  INSERT INTO auth.users (id, email) VALUES ('d1000000-0000-4000-8000-000000000004', 'First.Last.Tag@example.test');
  SELECT username INTO v_username FROM public.profiles WHERE id = 'd1000000-0000-4000-8000-000000000004';
  PERFORM pg_temp.check(v_username LIKE 'first_last_tag_%' AND char_length(v_username) <= 30,
    format('a colliding normalised name gets the id suffix and stays inside 30, found %s', v_username));

  -- a fully non-ASCII local part: deliberate system name, no email in it
  INSERT INTO auth.users (id, email) VALUES ('d1000000-0000-4000-8000-000000000005', 'محمد@example.test');
  SELECT username INTO v_username FROM public.profiles WHERE id = 'd1000000-0000-4000-8000-000000000005';
  PERFORM pg_temp.check(v_username LIKE 'user_%' AND v_username NOT LIKE '%example%',
    format('a non-ASCII local part gets a system name and no part of the address, found %s', v_username));

  -- too short: 'ab' is inside the alphabet but under the length bound
  INSERT INTO auth.users (id, email) VALUES ('d1000000-0000-4000-8000-000000000006', 'ab@example.test');
  SELECT username, char_length(username) INTO v_username, v_len FROM public.profiles WHERE id = 'd1000000-0000-4000-8000-000000000006';
  PERFORM pg_temp.check(v_len >= 3 AND v_len <= 30,
    format('a two-character local part lands inside 3..30, found %s (%s)', v_username, v_len));

  -- too long: 40 characters, normalised and cut to 30
  INSERT INTO auth.users (id, email) VALUES ('d1000000-0000-4000-8000-000000000007', repeat('a', 40) || '@example.test');
  SELECT username, char_length(username) INTO v_username, v_len FROM public.profiles WHERE id = 'd1000000-0000-4000-8000-000000000007';
  PERFORM pg_temp.check(v_len = 30,
    format('a 40-character local part is cut to 30, found length %s', v_len));

  -- the longest possible base, taken: the suffix must not push it past 30
  INSERT INTO auth.users (id, email) VALUES ('d1000000-0000-4000-8000-000000000008', repeat('b', 30) || '@example.test');
  INSERT INTO auth.users (id, email) VALUES ('d1000000-0000-4000-8000-000000000009', repeat('B', 30) || '@example.test');
  SELECT username, char_length(username) INTO v_username, v_len FROM public.profiles WHERE id = 'd1000000-0000-4000-8000-000000000009';
  PERFORM pg_temp.check(v_len = 30 AND v_username LIKE 'b%',
    format('a suffixed 30-character base stays at 30, found %s (%s)', v_username, v_len));

  -- and every name this suite created is inside the alphabet
  PERFORM pg_temp.check(
    (SELECT count(*) FROM public.profiles
      WHERE id::text LIKE 'd1000000-%' AND NOT public.username_charset_ok(username)) = 0,
    'every username the trigger wrote here is inside the app alphabet');
END $$;

ROLLBACK;
