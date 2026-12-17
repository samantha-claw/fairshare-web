-- [DB] Behavioural tests for #250: a group that holds money cannot be deleted.
--
-- The problem this pins shut: `groups` is deleted by a plain DELETE under the `groups_delete` policy,
-- which lets the owner and nobody else. The expenses and settlements stay behind because their foreign
-- keys are RESTRICT, but `group_members` and `balances` go with the group - so an owner could remove
-- other people's place in the ledger unilaterally, and the only thing in the way was a raw foreign-key
-- error that said nothing about what to do instead.
--
-- What this file asserts, in order:
--   1. an owner cannot delete a group that has an expense, and the refusal carries its own SQLSTATE
--      (P0252), the two counts in DETAIL, and a hint that names transfer ownership;
--   2. the same for a group that has a settlement and no expenses - the two conditions are separate;
--   3. an empty group still deletes, because a guard that traps somebody in a group they cannot remove
--      when it is genuinely empty is its own bug;
--   4. the guard is about the data, not a permanent lock: once the expense and the settlement are gone,
--      the same group deletes normally;
--   5. a member who is not the owner still deletes nothing - that is the policy's job, and it is
--      asserted here so the two protections are not confused for each other.
--
-- WHAT THIS FILE CANNOT DO: prove the app shows a good sentence. It pins the refusal's code, counts and
-- hint; the copy is the app's.
--
-- Proven able to bite: with the migration rolled back, section 1 fails - the delete succeeds and takes
-- the group with it, and the test says so with its own sentence.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/group_delete_guard.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job.

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', 'e1111111-1111-4111-8111-111111111111'),  -- owner of all three groups
  ('u2', 'e2222222-2222-4222-8222-222222222222'),  -- member, not owner
  ('g1', 'e3333333-3333-4333-8333-333333333333'),  -- has an expense
  ('g2', 'e4444444-4444-4444-8444-444444444444'),  -- has a settlement, no expenses
  ('g3', 'e5555555-5555-4555-8555-555555555555'),  -- empty
  ('e1', 'e6666666-6666-4666-8666-666666666666');  -- the expense in g1

-- Clean-up in dependency order: the guard makes deleting a group before its rows impossible, which is
-- the point of the migration, so the fixtures have to go the way a real delete would.
DELETE FROM public.expense_splits WHERE expense_id IN (SELECT id FROM public.expenses WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3')));
DELETE FROM public.expenses        WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'));
DELETE FROM public.settlements     WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'));
DELETE FROM public.activity_log    WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'));
DELETE FROM public.group_members   WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'));
DELETE FROM public.groups          WHERE id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'));
DELETE FROM public.profiles        WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2'));
DELETE FROM auth.users             WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'gd_u1@example.test', '{"username":"gd_u1"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'gd_u2@example.test', '{"username":"gd_u2"}');

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'gd_u1', 'GD Owner'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'gd_u2', 'GD Member')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Group with an expense', (SELECT v FROM t_ids WHERE k='u1'), 'EGP'),
       ((SELECT v FROM t_ids WHERE k='g2'), 'Group with a settlement', (SELECT v FROM t_ids WHERE k='u1'), 'EGP'),
       ((SELECT v FROM t_ids WHERE k='g3'), 'Empty group', (SELECT v FROM t_ids WHERE k='u1'), 'EGP');

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g3'), (SELECT v FROM t_ids WHERE k='u1'), 'owner');

INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='g1'), 'Dinner', 20.00, 'EGP',
        (SELECT v FROM t_ids WHERE k='u1'), 'equal', (SELECT v FROM t_ids WHERE k='u1'), current_date);
INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u1'), 10.00),
       ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u2'), 10.00);

-- A settlement and no expenses: currency is stamped by the trigger from the group.
INSERT INTO public.settlements (group_id, from_user, to_user, amount, created_by, status)
VALUES ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u2'), (SELECT v FROM t_ids WHERE k='u1'),
        5.00, (SELECT v FROM t_ids WHERE k='u2'), 'pending');

-- Helpers -----------------------------------------------------------------------------------------
CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

-- Deletes a group as a given user. Returns 'ok:<rows>' or '<SQLSTATE>|<detail>|<hint>'.
CREATE FUNCTION pg_temp.try_delete(p_uid uuid, p_group uuid) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_prev   text := current_setting('role');
  v_rows   integer;
  v_detail text;
  v_hint   text;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  BEGIN
    DELETE FROM public.groups WHERE id = p_group;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    PERFORM set_config('role', v_prev, true);
    RETURN 'ok:' || v_rows;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL, v_hint = PG_EXCEPTION_HINT;
    PERFORM set_config('role', v_prev, true);
    RETURN SQLSTATE || '|' || coalesce(v_detail, '') || '|' || coalesce(v_hint, '');
  END;
END $$;

-- 1. A group with an expense ----------------------------------------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_r  text;
BEGIN
  v_r := pg_temp.try_delete(v_u1, v_g1);
  PERFORM pg_temp.check(v_r LIKE 'P0252|%',
    'an owner cannot delete a group that has an expense (' || v_r || ')');
  PERFORM pg_temp.check(v_r LIKE '%expenses=1%',
    'and the refusal carries the expense count in DETAIL (' || v_r || ')');
  PERFORM pg_temp.check(v_r LIKE '%settlements=0%',
    'and the settlement count, so the app can say which (' || v_r || ')');
  PERFORM pg_temp.check(v_r ILIKE '%transfer ownership%',
    'and the hint names transfer ownership as the way out (' || v_r || ')');

  PERFORM pg_temp.check(EXISTS (SELECT 1 FROM public.groups WHERE id = v_g1),
    'the group is still there after the refused delete');
  PERFORM pg_temp.check(EXISTS (SELECT 1 FROM public.group_members WHERE group_id = v_g1 AND user_id = v_u1),
    'and so is its membership row, so nothing cascaded away');
END $$;

-- 2. A group with a settlement and no expenses ----------------------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_g2 uuid := (SELECT v FROM t_ids WHERE k='g2');
  v_r  text;
BEGIN
  v_r := pg_temp.try_delete(v_u1, v_g2);
  PERFORM pg_temp.check(v_r LIKE 'P0252|%',
    'an owner cannot delete a group that has a settlement (' || v_r || ')');
  PERFORM pg_temp.check(v_r LIKE '%settlements=1%',
    'and the settlement count is the one that is non-zero (' || v_r || ')');
  PERFORM pg_temp.check(v_r LIKE '%expenses=0%',
    'with the expense count at zero (' || v_r || ')');
  PERFORM pg_temp.check(EXISTS (SELECT 1 FROM public.groups WHERE id = v_g2),
    'the group survives');
END $$;

-- 3. An empty group still deletes -----------------------------------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_g3 uuid := (SELECT v FROM t_ids WHERE k='g3');
  v_r  text;
BEGIN
  v_r := pg_temp.try_delete(v_u1, v_g3);
  PERFORM pg_temp.check(v_r = 'ok:1',
    'an empty group still deletes, so the guard does not trap anyone (' || v_r || ')');
  PERFORM pg_temp.check(NOT EXISTS (SELECT 1 FROM public.groups WHERE id = v_g3),
    'and it is really gone');
END $$;

-- 4. The guard is the data, not a permanent lock ---------------------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_r  text;
BEGIN
  PERFORM set_config('role', 'postgres', true);
  DELETE FROM public.expense_splits WHERE expense_id = (SELECT v FROM t_ids WHERE k='e1');
  DELETE FROM public.expenses WHERE id = (SELECT v FROM t_ids WHERE k='e1');
  PERFORM set_config('role', 'postgres', true);

  v_r := pg_temp.try_delete(v_u1, v_g1);
  PERFORM pg_temp.check(v_r = 'ok:1',
    'once the expense is gone the same group deletes (' || v_r || ')');
END $$;

-- 5. A non-owner still deletes nothing, and that is the policy's job -------------------------------
DO $$
DECLARE
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_g2 uuid := (SELECT v FROM t_ids WHERE k='g2');
  v_r  text;
BEGIN
  v_r := pg_temp.try_delete(v_u2, v_g2);
  PERFORM pg_temp.check(v_r = 'ok:0',
    'a member who is not the owner deletes 0 rows, refused by the policy not the guard (' || v_r || ')');
  PERFORM pg_temp.check(EXISTS (SELECT 1 FROM public.groups WHERE id = v_g2),
    'and the group survives');
END $$;

ROLLBACK;
