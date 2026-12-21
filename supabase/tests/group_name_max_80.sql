-- [DB] Behavioural tests for #296's database half: the column refuses a group name the app refuses.
--
-- What it asserts, in order:
--   1. the constraint exists, is validated, and its definition carries 80 rather than 100;
--   2. an 80-character name is accepted and an 81-character one is refused with 23514, so the boundary
--      is the number and not something else about the row;
--   3. `create_group` still refuses above 80 - read from its own source, because the point of this
--      migration is that the column now agrees with the function, and a test that only read the
--      column could not tell;
--   4. nothing already stored is longer than 80.
--
-- WHAT THIS FILE CANNOT DO: prove the app's `GROUP_NAME_MAX_LENGTH` is 80. That is
-- `tests/group-name-limit.test.ts` (#405), the only place both the constant and the function's text
-- are readable at once.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/group_name_max_80.sql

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

-- ── 1. The constraint ─────────────────────────────────────────────────────────────────────────────
SELECT pg_temp.check(
  (SELECT count(*) FROM pg_constraint
    WHERE conrelid = 'public.groups'::regclass
      AND conname = 'group_name_length' AND contype = 'c' AND convalidated) = 1,
  'group_name_length exists on public.groups and is validated');

SELECT pg_temp.check(
  (SELECT pg_get_constraintdef(oid) LIKE '%<= 80%'
     FROM pg_constraint
    WHERE conrelid = 'public.groups'::regclass AND conname = 'group_name_length'),
  'its upper bound is 80');

SELECT pg_temp.check(
  (SELECT obj_description(oid, 'pg_constraint') LIKE '#296:%'
     FROM pg_constraint
    WHERE conrelid = 'public.groups'::regclass AND conname = 'group_name_length'),
  'it carries the comment naming the three places the number lives in');

-- ── 2. The boundary ───────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE
  v_owner uuid;
  v_sqlstate text;
BEGIN
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES ('b1000000-0000-0000-0000-000000000001', 'gn@example.test', '{"username":"gn_owner"}')
  ON CONFLICT (id) DO NOTHING;
  v_owner := 'b1000000-0000-0000-0000-000000000001';

  INSERT INTO public.groups (id, name, owner_id, currency)
  VALUES ('c2000000-0000-0000-0000-000000000001', repeat('n', 80), v_owner, 'USD');
  PERFORM pg_temp.check(true, 'an 80-character group name is accepted');

  BEGIN
    INSERT INTO public.groups (id, name, owner_id, currency)
    VALUES ('c2000000-0000-0000-0000-000000000002', repeat('n', 81), v_owner, 'USD');
    v_sqlstate := 'inserted';
  EXCEPTION WHEN check_violation THEN
    v_sqlstate := '23514';
  END;
  PERFORM pg_temp.check(v_sqlstate = '23514',
    'an 81-character group name is refused by the column (got ' || v_sqlstate || ')');

  BEGIN
    INSERT INTO public.groups (id, name, owner_id, currency)
    VALUES ('c2000000-0000-0000-0000-000000000003', '', v_owner, 'USD');
    v_sqlstate := 'inserted';
  EXCEPTION WHEN check_violation THEN
    v_sqlstate := '23514';
  END;
  PERFORM pg_temp.check(v_sqlstate = '23514',
    'and so is an empty name, which the lower bound still owns (got ' || v_sqlstate || ')');
END $$;

-- ── 3. The function the column now agrees with ───────────────────────────────────────────────────
-- Pinned to the real signature: a test that matched on the name alone would pass against any
-- overload that happened to sit next to it.
SELECT pg_temp.check(
  (SELECT p.prosrc LIKE '%char_length(v_name) > 80%'
     FROM pg_proc p
    WHERE p.proname = 'create_group'
      AND pg_get_function_identity_arguments(p.oid) =
          'p_name text, p_description text, p_currency text, p_member_ids uuid[]'),
  'create_group still refuses above 80, so the column and the function hold the same number');

-- ── 4. Nothing stored is longer than the new limit ───────────────────────────────────────────────
SELECT pg_temp.check(
  (SELECT count(*) FROM public.groups WHERE char_length(name) > 80) = 0,
  'no stored group name is longer than 80 characters');

ROLLBACK;
