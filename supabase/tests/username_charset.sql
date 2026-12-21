-- [DB] Behavioural tests for #382: the username alphabet has one definition in the database.
--
-- Before this, the rule lived as a literal inside `public.username_available(text)`. The app's copy
-- was single-sourced in #381; this file is about the database's.
--
-- What it asserts, in order:
--   1. the shape: one immutable function holds the alphabet, and the RPC reads it;
--   2. the RPC answers exactly what it answered before this migration at every edge - null, empty,
--      too short, too long, upper-case, hyphen, padded, an existing name, an existing name
--      upper-cased, and a free name;
--   3. the two agree over a matrix of inputs, which is the assertion that catches the RPC gaining its
--      own copy again;
--   4. the single source is real rather than nominal: inside this transaction the function is
--      redefined to allow a dot, and the RPC immediately accepts a dotted name. If the RPC still held
--      its own copy, that case would fail;
--   5. `profiles.username` carries the charset constraint #382 added as its second half, and this file
--      says so out loud: #387 deliberately stopped at the function, and the column rule arrived later,
--      after the writers that could violate it were fixed.
--
-- WHAT THIS FILE CANNOT DO: prove what Dev holds. That was counted read-only before the migration was
-- written (33 profiles, 0 outside the alphabet, 0 outside 3..30).
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/username_charset.sql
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

-- ── Fixtures ────────────────────────────────────────────────────────────────────────────────
-- `profiles.id` is a foreign key to `auth.users` and `handle_new_user` creates a profile per user, so
-- the users come first; one of them is then renamed to a name the RPC must call taken.
INSERT INTO auth.users (id, email, raw_user_meta_data)
SELECT ('b2000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid,
       'charset_u' || i || '@example.test',
       jsonb_build_object('username', 'seed_' || i)
FROM generate_series(1, 4) AS i
ON CONFLICT (id) DO NOTHING;

UPDATE public.profiles SET username = 'khaled_1'
 WHERE id = 'b2000000-0000-0000-0000-000000000001';

-- ── 1. Shape ────────────────────────────────────────────────────────────────────────────────
SELECT pg_temp.check(
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'username_charset_ok') = 1,
  'the alphabet function exists once');

SELECT pg_temp.check(
  (SELECT provolatile = 'i' AND NOT prosecdef
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'username_charset_ok'),
  'the alphabet function is immutable and is not a security definer');

SELECT pg_temp.check(
  (SELECT prosrc LIKE '%username_charset_ok%'
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'username_available'),
  'the RPC reads the shared function rather than carrying a literal');

SELECT pg_temp.check(
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'username_available' AND p.prosecdef) = 1,
  'the RPC is still a security definer, as it was');

-- ── 2. The RPC is unchanged ────────────────────────────────────────────────────────────────
SELECT pg_temp.check(public.username_available(NULL) IS FALSE, 'the RPC refuses NULL');
SELECT pg_temp.check(public.username_available('') IS FALSE, 'the RPC refuses the empty string');
SELECT pg_temp.check(public.username_available('ab') IS FALSE, 'the RPC refuses two characters');
SELECT pg_temp.check(public.username_available(repeat('a', 31)) IS FALSE, 'the RPC refuses thirty-one characters');
SELECT pg_temp.check(public.username_available('kha-led') IS FALSE, 'the RPC refuses a hyphen');
SELECT pg_temp.check(public.username_available('kha.led') IS FALSE, 'the RPC refuses a dot');
SELECT pg_temp.check(public.username_available('kha led') IS FALSE, 'the RPC refuses a space');
SELECT pg_temp.check(public.username_available('خالد') IS FALSE, 'the RPC refuses a non-ASCII name');
SELECT pg_temp.check(public.username_available('khaled_1') IS FALSE, 'the RPC says an existing name is taken');
SELECT pg_temp.check(public.username_available('KHALED_1') IS FALSE, 'the RPC treats the existing name case-insensitively');
SELECT pg_temp.check(public.username_available('  khaled_1  ') IS FALSE, 'the RPC trims before deciding');
SELECT pg_temp.check(public.username_available('fresh_name_1') IS TRUE, 'the RPC says a fresh name is free');
SELECT pg_temp.check(public.username_available('  fresh_name_2  ') IS TRUE, 'the RPC trims and still finds a free name');
-- The RPC normalises before it decides - it lowercases and trims - so an upper-case spelling of a
-- free name is free. That is the behaviour before this migration too, and it is asserted here so
-- nobody "fixes" it later.
SELECT pg_temp.check(public.username_available('Khaled') IS TRUE, 'the RPC lowercases, so an upper-case spelling of a free name is free');

-- ── 3. The two agree ───────────────────────────────────────────────────────────────────────
-- For every input: the RPC's answer must equal "the alphabet accepts it, the length accepts it, and no
-- row holds it". This is the assertion that catches one of the two gaining its own copy again.
WITH inputs(value) AS (
  VALUES ('khaled_1'), ('fresh_name_1'), ('ab'), ('abc'), (repeat('z', 30)), (repeat('z', 31)),
         ('Khaled'), ('kha-led'), ('kha.led'), ('kha led'), ('  fresh_name_3  '), (''), ('__')
),
expected AS (
  SELECT value,
         public.username_charset_ok(lower(btrim(value))) IS TRUE
           AND char_length(lower(btrim(value))) BETWEEN 3 AND 30
           AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE lower(p.username) = lower(btrim(value)))
           AS answer
    FROM inputs
)
SELECT pg_temp.check(
  (SELECT count(*) FROM expected WHERE public.username_available(value) IS DISTINCT FROM answer) = 0,
  'the RPC and the shared rule give the same answer on every input');

-- ── 4. One definition, proven by moving it ─────────────────────────────────────────────────
-- If the RPC held its own copy of the alphabet, widening the function would change nothing.
CREATE OR REPLACE FUNCTION public.username_charset_ok(p_value text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT p_value ~ '^[a-z0-9_.-]+$';
$function$;

SELECT pg_temp.check(public.username_available('dotted.name') IS TRUE,
  'widening the alphabet widens the RPC, so the RPC is not holding a copy');

CREATE OR REPLACE FUNCTION public.username_charset_ok(p_value text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT p_value ~ '^[a-z0-9_]+$';
$function$;

SELECT pg_temp.check(public.username_available('dotted.name') IS FALSE,
  'the narrow rule is back, and the dotted name is refused again');

-- ── 5. The column-level rule, which #382's second half added ───────────────────────────────
-- This file belongs to #387, which stopped at the function on purpose. #382 then put the same rule on
-- the column, after the writers that could violate it were fixed. The assertion is kept here so the
-- two migrations stay in view of each other, and so that dropping the constraint is a visible change
-- rather than a quiet one.
SELECT pg_temp.check(
  (SELECT count(*) FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%username_charset_ok%') = 1,
  'the charset rule #382 added is on profiles.username and reads the same function');

SELECT pg_temp.check(
  (SELECT count(*) FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass AND conname = 'username_length') = 1,
  'the length cap is still there and still owns 3 to 30');

ROLLBACK;
