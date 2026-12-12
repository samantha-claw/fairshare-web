-- [DB] Behavioural tests for #55: one index per shape, and the uniqueness that was never about the
-- number of indexes.
--
-- The migration drops sixteen duplicate objects. Two things could go wrong quietly, so both are pinned
-- here rather than assumed:
--
--   1. a duplicate comes back, or the dedupe leaves two copies because the next migration adds one
--      under a new name;
--   2. uniqueness or ON CONFLICT inference depended on a copy that was dropped.
--
-- The file runs inside one transaction and rolls back.

\set ON_ERROR_STOP on
BEGIN;

-- Fixtures -----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', '11111111-1111-1111-1111-111111111111'),
  ('u2', '22222222-2222-2222-2222-222222222222'),
  ('g1', '33333333-3333-3333-3333-333333333333');

DELETE FROM public.group_members WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.groups WHERE id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'dup_u1@example.test', '{"username":"dup_one"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'dup_u2@example.test', '{"username":"dup_two"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'dup_one', 'Dup One'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'dup_two', 'Dup Two')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.groups (id, name, owner_id, currency, invite_token)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Duplicate index check',
        (SELECT v FROM t_ids WHERE k='u1'), 'EGP', gen_random_uuid());

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner');

CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

-- 1. no duplicate index shape survives, apart from the archive that is left alone on purpose --------
DO $$
DECLARE
  v_dups integer;
  v_archive integer;
BEGIN
  WITH shapes AS (
    SELECT t.relname AS tbl,
           i.relname AS idx,
           -- the name is the only thing two duplicates differ by
           regexp_replace(pg_get_indexdef(i.oid), '^CREATE (UNIQUE )?INDEX \S+ ON ', '') AS shape
    FROM pg_index x
    JOIN pg_class i ON i.oid = x.indexrelid
    JOIN pg_class t ON t.oid = x.indrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public' AND t.relkind = 'r'
  ), grouped AS (
    SELECT tbl, shape, count(*) AS copies FROM shapes GROUP BY 1, 2 HAVING count(*) > 1
  )
  SELECT count(*) FILTER (WHERE tbl <> 'balances_archive'),
         count(*) FILTER (WHERE tbl = 'balances_archive')
    INTO v_dups, v_archive
  FROM grouped;

  PERFORM pg_temp.check(v_dups = 0,
    'no table outside the archive carries two indexes of the same shape (found ' || v_dups || ')');
  PERFORM pg_temp.check(v_archive = 2,
    'the retired balances table keeps exactly its two documented duplicate pairs (found ' || v_archive || ')');
END $$;

-- 2. the surviving object per shape is the one the migration says it kept ---------------------------
DO $$
DECLARE
  v_missing text;
BEGIN
  SELECT string_agg(name, ', ') INTO v_missing
  FROM (VALUES
    ('group_members_group_idx'), ('group_members_user_idx'), ('group_members_group_id_user_id_unique'),
    ('idx_expenses_group_id'), ('idx_expenses_paid_by'),
    ('idx_splits_expense_id'), ('idx_expense_splits_user_id'),
    ('idx_activity_log_group_created'),
    ('idx_settlements_from_user'), ('idx_settlements_to_user'),
    ('profiles_username_unique')
  ) AS keep(name)
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = keep.name
  );
  PERFORM pg_temp.check(v_missing IS NULL,
    'every surviving index is the one the migration kept (missing: ' || coalesce(v_missing, 'none') || ')');

  SELECT string_agg(name, ', ') INTO v_missing
  FROM (VALUES
    ('activity_log_group_idx'), ('splits_expense_idx'), ('idx_splits_user_id'), ('splits_user_idx'),
    ('expenses_group_idx'), ('expenses_paid_by_idx'), ('idx_gm_group_id'),
    ('idx_group_members_group_id'), ('idx_gm_user_id'), ('idx_gm_group_user'),
    ('idx_profiles_username'), ('profiles_username_key'),
    ('settlements_from_idx'), ('settlements_to_idx')
  ) AS gone(name)
  WHERE EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = gone.name
  );
  PERFORM pg_temp.check(v_missing IS NULL,
    'every dropped index is gone (still present: ' || coalesce(v_missing, 'none') || ')');
END $$;

-- 3. uniqueness is still enforced by the object that stayed ----------------------------------------
DO $$
DECLARE
  v_state text;
BEGIN
  BEGIN
    INSERT INTO public.group_members (group_id, user_id, role)
    VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'member');
    v_state := 'inserted';
  EXCEPTION WHEN unique_violation THEN
    v_state := 'refused';
  END;
  PERFORM pg_temp.check(v_state = 'refused',
    'a second membership for the same (group_id, user_id) is still refused');

  BEGIN
    INSERT INTO public.profiles (id, username, display_name)
    VALUES ('44444444-4444-4444-4444-444444444444', 'dup_one', 'Copycat');
    v_state := 'inserted';
  EXCEPTION WHEN unique_violation THEN
    v_state := 'refused';
  END;
  PERFORM pg_temp.check(v_state = 'refused',
    'a duplicate username is still refused');
END $$;

-- 4. ON CONFLICT inference still resolves against the constraint that stayed -----------------------
DO $$
DECLARE
  v_rows integer;
BEGIN
  INSERT INTO public.group_members (group_id, user_id, role)
  VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member')
  ON CONFLICT (group_id, user_id) DO NOTHING;

  INSERT INTO public.group_members (group_id, user_id, role)
  VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member')
  ON CONFLICT (group_id, user_id) DO NOTHING;

  SELECT count(*) INTO v_rows FROM public.group_members
  WHERE group_id = (SELECT v FROM t_ids WHERE k='g1') AND user_id = (SELECT v FROM t_ids WHERE k='u2');
  PERFORM pg_temp.check(v_rows = 1,
    'ON CONFLICT (group_id, user_id) DO NOTHING still works, one row after two inserts (' || v_rows || ')');
END $$;

ROLLBACK;
