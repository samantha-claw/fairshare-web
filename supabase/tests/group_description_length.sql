-- [DB] #578: the group description bound, on both doors, and the migration's refusal path.
--
-- Two things are worth pinning here and neither is visible from the app suite:
--   * the column refuses a description over 500 while still accepting one at exactly 500. A bound
--     asserted only from above would also pass if the CHECK said `< 500`, which refuses a legal value;
--   * `create_group`, the only writer, refuses over-length text with its own sentence instead of
--     letting the CHECK raise a bare 23514, and leaves no group behind when it does.
--
-- The migration's DO block runs once, at apply time, so applying the file again cannot exercise it.
-- Section 4 copies the guard, runs it against a row that violates it with the constraint dropped, and
-- requires it to raise without touching the row. The copy can drift from the migration; what the copy
-- proves is that the shape refuses rather than truncates, and
-- tests/group-description-length.test.ts pins the migration's own text to the same bound and the same
-- absence of a rewrite.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/group_description_length.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job.

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('owner', '7a111111-1111-4111-8111-111111111111');

DELETE FROM public.activity_log WHERE group_id IN (SELECT id FROM public.groups WHERE owner_id IN (SELECT v FROM t_ids));
DELETE FROM public.group_members WHERE user_id IN (SELECT v FROM t_ids) OR group_id IN (SELECT id FROM public.groups WHERE owner_id IN (SELECT v FROM t_ids));
DELETE FROM public.groups WHERE owner_id IN (SELECT v FROM t_ids);
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids);
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids);

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='owner'), 'dl_owner@example.test', '{"username":"dl_owner"}')
ON CONFLICT (id) DO NOTHING;

-- The signup trigger normally writes this; the insert is explicit so the owner's FK exists even if
-- the trigger is not in play on this instance (the same belt-and-braces create_group.sql uses).
INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='owner'), 'dl_owner', 'DL Owner')
ON CONFLICT (id) DO NOTHING;

CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated, anon;

CREATE FUNCTION pg_temp.be(p_uid uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role','authenticated')::text, true);
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.be(uuid) TO authenticated, anon;

-- 1. the constraint exists, is the column's, and tolerates NULL ------------------------------------
DO $$
DECLARE
  v_def text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def
  FROM pg_constraint
  WHERE conrelid = 'public.groups'::regclass AND conname = 'group_description_length';

  PERFORM pg_temp.check(v_def IS NOT NULL, 'group_description_length exists on public.groups');
  PERFORM pg_temp.check(v_def LIKE '%500%', 'the constraint caps at 500 (' || coalesce(v_def, 'missing') || ')');
  PERFORM pg_temp.check(v_def LIKE '%IS NULL%',
    'and it tolerates a NULL description, so an empty one is still storable (' || coalesce(v_def, 'missing') || ')');
END $$;

-- 2. exactly 500 is stored, 501 is refused --------------------------------------------------------
DO $$
DECLARE
  v_owner uuid := (SELECT v FROM t_ids WHERE k='owner');
  v_at    uuid := '7a222222-2222-4222-8222-222222222222';
  v_over  uuid := '7a333333-3333-4333-8333-333333333333';
  v_len   integer;
  v_refused boolean := false;
BEGIN
  INSERT INTO public.groups (id, name, description, owner_id, currency)
  VALUES (v_at, 'dl_at_bound', repeat('x', 500), v_owner, 'USD');
  SELECT char_length(description) INTO v_len FROM public.groups WHERE id = v_at;
  PERFORM pg_temp.check(v_len = 500, 'a description of exactly 500 characters is stored (length ' || coalesce(v_len::text, 'NULL') || ')');

  BEGIN
    INSERT INTO public.groups (id, name, description, owner_id, currency)
    VALUES (v_over, 'dl_over_bound', repeat('x', 501), v_owner, 'USD');
  EXCEPTION WHEN check_violation THEN
    v_refused := true;
  END;
  PERFORM pg_temp.check(v_refused, 'a description of 501 characters is refused by the constraint');
  PERFORM pg_temp.check(NOT EXISTS (SELECT 1 FROM public.groups WHERE id = v_over),
    'and no group row is left behind by the refused insert');
END $$;

-- 3. the writer refuses with its own sentence, and 500 still lands through it ---------------------
DO $$
DECLARE
  v_prev  text := current_setting('role');
  v_owner uuid := (SELECT v FROM t_ids WHERE k='owner');
  v_gid   uuid;
  v_msg   text;
  v_raised boolean := false;
BEGIN
  PERFORM pg_temp.be(v_owner);

  BEGIN
    PERFORM public.create_group('dl_rpc_over', repeat('y', 501), 'USD', '{}'::uuid[]);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    v_raised := true;
  END;

  v_gid := public.create_group('dl_rpc_at', repeat('y', 500), 'USD', '{}'::uuid[]);
  PERFORM set_config('role', v_prev, true);

  PERFORM pg_temp.check(v_raised, 'create_group refuses a 501-character description');
  PERFORM pg_temp.check(v_msg = 'Group description is too long.',
    'with its own sentence rather than the CHECK''s 23514 (got ' || coalesce(v_msg, 'NULL') || ')');
  PERFORM pg_temp.check(NOT EXISTS (SELECT 1 FROM public.groups WHERE name = 'dl_rpc_over'),
    'and no group is left behind by the refused call');
  PERFORM pg_temp.check(v_gid IS NOT NULL
    AND (SELECT char_length(description) FROM public.groups WHERE id = v_gid) = 500,
    'a description of exactly 500 characters still lands through create_group');
END $$;

-- 4. the migration's DO block refuses a violating row instead of truncating it --------------------
--    The constraint is dropped so a violating row can exist at all, then the guard is run verbatim.
--    The whole file rolls back, so nothing survives this section.
DO $$
DECLARE
  v_owner   uuid := (SELECT v FROM t_ids WHERE k='owner');
  v_bad     uuid := '7a444444-4444-4444-8444-444444444444';
  v_too_long integer;
  v_longest  integer;
  v_refused  boolean := false;
  v_msg      text;
  v_len      integer;
BEGIN
  EXECUTE 'ALTER TABLE public.groups DROP CONSTRAINT group_description_length';

  INSERT INTO public.groups (id, name, description, owner_id, currency)
  VALUES (v_bad, 'dl_migration_guard', repeat('z', 600), v_owner, 'USD');

  BEGIN
    SELECT count(*), max(char_length(description))
      INTO v_too_long, v_longest
    FROM public.groups
    WHERE char_length(description) > 500;

    IF v_too_long > 0 THEN
      RAISE EXCEPTION
        'refusing to add the group-description limit: % group(s) already hold a description longer than 500 characters (longest is %)',
        v_too_long, v_longest
        USING HINT = 'Nothing has been changed. Those descriptions keep their length until their owner decides what they should become; this migration does not truncate or rewrite an existing group.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    v_refused := true;
  END;

  SELECT char_length(description) INTO v_len FROM public.groups WHERE id = v_bad;

  PERFORM pg_temp.check(v_refused, 'the migration guard raises when a row is over the bound');
  PERFORM pg_temp.check(v_msg LIKE '%already hold a description longer than 500 characters%',
    'and its message names the violation (got ' || coalesce(v_msg, 'NULL') || ')');
  PERFORM pg_temp.check(v_len = 600,
    'the offending description is left at its own length, not truncated (length ' || coalesce(v_len::text, 'NULL') || ')');
END $$;

ROLLBACK;
