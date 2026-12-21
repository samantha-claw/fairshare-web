-- [DB] Behavioural tests for #382's column half: the username alphabet is a fact about the column.
--
-- #387 put the alphabet in `public.username_charset_ok(text)` and pointed the availability RPC at it,
-- and stopped there on purpose. This file covers the follow-up: the same function as a CHECK on
-- `profiles.username`, installed after `20261221180000_username_normalise` and
-- `20261221185000_backfill_username_normalise`, so that every writer the database has already produces
-- names inside it.
--
-- What it asserts, in order:
--   1. the constraint exists, is a CHECK, and reads `username_charset_ok` rather than carrying a second
--      copy of the regex;
--   2. what the constraint refuses - a dot, a plus, a hyphen, mixed case, a leading space - each with
--      SQLSTATE 23514 and the constraint's own name in the error, not some other constraint's;
--   3. what it accepts: every shape the normaliser can produce. `first_last_tag`, the `user_` plus eight
--      hex digits fallback, and a 23 + 1 + 6 suffixed name at exactly 30 characters - the case that
--      would fail the very CHECK it exists to satisfy if the arithmetic were wrong;
--   4. the property rather than the strings: over a matrix of raw inputs, whatever
--      `public.username_normalize` returns, after the same clamp the trigger applies, is accepted by the
--      column - so the writer and the rule cannot drift apart again;
--   5. the length rule is untouched: `username_length` still owns 3..30.
--
-- Everything runs inside a transaction that rolls back, so the file leaves no rows behind.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/profiles_username_charset.sql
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

-- Fixtures: 40 users, so `handle_new_user` gives each one a profile row that the tests can rename.
INSERT INTO auth.users (id, email, raw_user_meta_data)
SELECT ('c3000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid,
       'charset_col_' || i || '@example.test',
       jsonb_build_object('username', 'col_seed_' || i)
FROM generate_series(1, 40) AS i
ON CONFLICT (id) DO NOTHING;

-- Rename a profile and report what happened: 'ok', or the SQLSTATE the write raised.
CREATE FUNCTION pg_temp.set_username(p_id uuid, p_username text) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.profiles SET username = p_username WHERE id = p_id;
  RETURN 'ok';
EXCEPTION WHEN others THEN
  RETURN SQLSTATE;
END $$;

CREATE FUNCTION pg_temp.uid(p_n integer) RETURNS uuid
LANGUAGE sql IMMUTABLE AS $$
  SELECT ('c3000000-0000-0000-0000-0000000000' || lpad(p_n::text, 2, '0'))::uuid;
$$;

-- ── 1. Shape ──────────────────────────────────────────────────────────────────────────────────────
SELECT pg_temp.check(
  (SELECT count(*) FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass
      AND conname = 'profiles_username_charset'
      AND contype = 'c') = 1,
  'the charset constraint exists on profiles.username, as a CHECK');

SELECT pg_temp.check(
  (SELECT pg_get_constraintdef(oid) FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass AND conname = 'profiles_username_charset')
  = 'CHECK (username_charset_ok(username))',
  'it reads the function #387 made the single definition, rather than its own copy of the regex');

-- ── 2. What it refuses ───────────────────────────────────────────────────────────────────────────
SELECT pg_temp.check(pg_temp.set_username(pg_temp.uid(1), 'dotted.name') = '23514',
  'a dot is refused by the charset check (got ' || pg_temp.set_username(pg_temp.uid(1), 'dotted.name') || ')');

SELECT pg_temp.check(pg_temp.set_username(pg_temp.uid(2), 'plus+name') = '23514',
  'a plus is refused (got ' || pg_temp.set_username(pg_temp.uid(2), 'plus+name') || ')');

SELECT pg_temp.check(pg_temp.set_username(pg_temp.uid(3), 'kebab-case') = '23514',
  'a hyphen is refused (got ' || pg_temp.set_username(pg_temp.uid(3), 'kebab-case') || ')');

SELECT pg_temp.check(pg_temp.set_username(pg_temp.uid(4), 'MixedCase') = '23514',
  'mixed case is refused, which is the change this half makes to what a caller can store (got '
  || pg_temp.set_username(pg_temp.uid(4), 'MixedCase') || ')');

SELECT pg_temp.check(pg_temp.set_username(pg_temp.uid(5), ' leading_space') = '23514',
  'a leading space is refused (got ' || pg_temp.set_username(pg_temp.uid(5), ' leading_space') || ')');

-- The refusal names the constraint, so a failure here is this rule and not another one.
DO $$
DECLARE
  v_msg text;
BEGIN
  BEGIN
    UPDATE public.profiles SET username = 'dotted.name' WHERE id = pg_temp.uid(6);
    v_msg := 'no error';
  EXCEPTION WHEN others THEN
    v_msg := SQLERRM;
  END;
  PERFORM pg_temp.check(v_msg LIKE '%profiles_username_charset%',
    'the error names the charset constraint, so a refusal is this rule rather than a neighbour (got '
    || v_msg || ')');
END $$;

-- ── 3. What it accepts: every shape the writers produce ──────────────────────────────────────────
SELECT pg_temp.check(pg_temp.set_username(pg_temp.uid(10), 'first_last_tag') = 'ok',
  'the normalised form of a dotted, plussed address is accepted');

SELECT pg_temp.check(pg_temp.set_username(pg_temp.uid(11), 'user_9f3c1a2b') = 'ok',
  'the system fallback the trigger writes, user_ plus eight hex digits, is accepted');

SELECT pg_temp.check(
  pg_temp.set_username(pg_temp.uid(12), left(repeat('b', 23), 23) || '_' || 'e10000') = 'ok',
  'a 23 + 1 + 6 suffixed name at exactly 30 characters is accepted, so the suffix cannot fail the rule it exists to satisfy');

SELECT pg_temp.check(
  (SELECT char_length(username) FROM public.profiles WHERE id = pg_temp.uid(12)) = 30,
  'and that accepted name really is 30 characters long, not 31');

SELECT pg_temp.check(pg_temp.set_username(pg_temp.uid(13), repeat('a', 30)) = 'ok',
  'a plain 30-character name is still accepted, so the bound did not move');

-- ── 4. The property, not the strings ─────────────────────────────────────────────────────────────
-- For every raw input that used to break the writers, the value the normaliser produces - after the
-- same 30-character clamp and the same short-value fallback the trigger applies - must be storable.
DO $$
DECLARE
  v_inputs text[] := ARRAY[
    'first.last+tag', 'firstlast+tag', 'OK_Name', 'first..last', '.leading.', 'trailing.',
    'ab', 'a', '', 'محمد', 'khaled', '  spaced  out  ', repeat('x', 40), 'user_9f3c1a2b',
    'a_b-c.d+e', 'NAME'
  ];
  i integer := 0;
  v_raw text;
  v_final text;
  v_sqlstate text;
BEGIN
  FOREACH v_raw IN ARRAY v_inputs LOOP
    i := i + 1;
    v_final := public.username_normalize(v_raw);
    v_final := left(v_final, 30);
    IF char_length(v_final) < 3 THEN
      v_final := 'user_' || substr(replace(pg_temp.uid(20 + i)::text, '-', ''), 1, 8);
    END IF;

    PERFORM pg_temp.check(public.username_charset_ok(v_final),
      format('the normalised form of %L satisfies the alphabet (%s)', v_raw, v_final));

    v_sqlstate := pg_temp.set_username(pg_temp.uid(20 + i), v_final);
    -- The property under test is the alphabet: the column must not refuse the normaliser's output for
    -- being outside it. A uniqueness refusal is a different rule and is not this test's subject - it
    -- happens here when a matrix input normalises onto a name an earlier assertion already stored.
    PERFORM pg_temp.check(v_sqlstate IN ('ok', '23505'),
      format('and the column never refuses it for its characters, only for uniqueness (%L gave %s)',
             v_raw, v_sqlstate));
  END LOOP;
END $$;

-- ── 5. The length rule is untouched ──────────────────────────────────────────────────────────────
SELECT pg_temp.check(
  (SELECT count(*) FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass AND conname = 'username_length') = 1,
  'username_length is still there and still owns the bound');

SELECT pg_temp.check(pg_temp.set_username(pg_temp.uid(30), repeat('a', 31)) = '23514',
  'a 31-character name is still refused, by the length rule (got '
  || pg_temp.set_username(pg_temp.uid(30), repeat('a', 31)) || ')');

SELECT pg_temp.check(pg_temp.set_username(pg_temp.uid(31), 'ab') = '23514',
  'and a two-character name is still refused (got '
  || pg_temp.set_username(pg_temp.uid(31), 'ab') || ')');

ROLLBACK;
