-- [DB] #675: the baseline's add_creator_to_group_members body is not valid plpgsql.
--
-- `20261210202000_baseline_public_schema.sql:292-299` closes the INSERT with a semicolon and then
-- writes `ON CONFLICT (group_id, user_id) DO NOTHING` as its own statement. plpgsql compiles a body on
-- first call, so nothing noticed at creation - the baseline sets `check_function_bodies = false` at
-- `:16` - and every call would raise `syntax error at or near "ON"` instead of adding the owner.
--
-- This test fires the function the way a trigger would, so it fails against that body and passes once
-- the clause is back inside the INSERT.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/add_creator_to_group_members.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job, after the whole chain is applied.

\set ON_ERROR_STOP on
BEGIN;

-- Fixtures ----------------------------------------------------------------------------------------
-- The profile row is created by the auth trigger, so only the auth user is inserted here.
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('owner', '11111111-1111-1111-1111-111111111111'),
  ('g1',    '44444444-4444-4444-4444-444444444444'),
  ('g2',    '55555555-5555-5555-5555-555555555555');

DELETE FROM public.group_members WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2'));
DELETE FROM public.groups WHERE id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2'));
DELETE FROM public.profiles WHERE id = (SELECT v FROM t_ids WHERE k='owner');
DELETE FROM auth.users WHERE id = (SELECT v FROM t_ids WHERE k='owner');

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='owner'), 'owner@example.test', '{"username":"group_owner"}');

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='owner'), 'group_owner', 'Group Owner')
ON CONFLICT (id) DO NOTHING;

-- Helpers -----------------------------------------------------------------------------------------
CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

-- The function is a trigger body, so the only way to run it is to attach it the way it was meant to
-- be attached and insert a group.
CREATE TRIGGER trg_add_creator_for_test
  AFTER INSERT ON public.groups
  FOR EACH ROW EXECUTE FUNCTION public.add_creator_to_group_members();

-- 1. The owner lands in group_members ---------------------------------------------------------------
INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Group one', (SELECT v FROM t_ids WHERE k='owner'), 'EGP');

SELECT pg_temp.check(
  EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = (SELECT v FROM t_ids WHERE k='g1')
      AND user_id  = (SELECT v FROM t_ids WHERE k='owner')
      AND role = 'owner'
  ),
  'inserting a group adds its creator to group_members as owner');

-- 2. And the conflict clause does its job when the owner is already a member ------------------------
-- That state is unreachable through a plain insert while the schema is enforced: `group_members` and the
-- `log_member_added` trigger both key on `group_id`, so a membership cannot exist before its group. The
-- clause is there so the statement stays correct if the schema ever allows it, so the test builds the
-- state the only way it can - replica mode for the one insert, which skips the foreign key and the log
-- trigger, then back to normal before the group insert so the trigger under test really fires. What this
-- proves is that `DO NOTHING` belongs to the INSERT: a body with the clause outside it never gets here.
SET session_replication_role = replica;

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='owner'), 'owner');

SET session_replication_role = origin;

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='g2'), 'Group two', (SELECT v FROM t_ids WHERE k='owner'), 'EGP');

SELECT pg_temp.check(
  (SELECT count(*) FROM public.group_members
   WHERE group_id = (SELECT v FROM t_ids WHERE k='g2')
     AND user_id  = (SELECT v FROM t_ids WHERE k='owner')) = 1,
  'a creator who is already a member is not inserted twice');

-- 3. A group with no owner row still gets exactly one -------------------------------------------------
SELECT pg_temp.check(
  (SELECT count(*) FROM public.group_members WHERE group_id = (SELECT v FROM t_ids WHERE k='g1')) = 1,
  'exactly one membership row is written per group');

DROP TRIGGER trg_add_creator_for_test ON public.groups;

ROLLBACK;
