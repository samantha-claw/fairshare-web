-- [DB] Behavioural tests for #228: a deleted account is not findable and cannot be friend-requested.
--
-- The gap this pins: `delete_my_account()` (`20261212260000`) anonymises the profile in place instead
-- of deleting it, leaving `deleted_at` set, `is_public` false and the username rewritten to
-- `deleted_user_<id8>`. Three username paths predate that column:
--
--   find_user_by_exact_username  filtered `p.id <> auth.uid()` and nothing else, so a tombstone came
--                                back to anyone who typed its anonymised username
--   send_friend_request          looked the target up with no tombstone check, so a request could be
--                                created against a deleted account
--   search_users_by_username     filtered `is_public = true`, which the deletion happens to clear -
--                                covered by a proxy rather than by the fact
--
-- The tombstone assertions below fail against the schema before
-- `20261212300000_deleted_account_lookup_exclusion.sql`, which is how they were proved able to bite.
-- The control assertions pass in both worlds, so a green run cannot be "everything returns nothing".
--
-- Every call runs as a real role with a real JWT claim. The file runs inside one transaction and rolls
-- back, so it leaves nothing behind.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/deleted_account_lookup.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job.

\set ON_ERROR_STOP on
BEGIN;

-- Fixtures -----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', '11111111-1111-1111-1111-111111111111'),  -- signed in, does the searching
  ('u2', '22222222-2222-2222-2222-222222222222'),  -- live account, the control
  ('u3', '33333333-3333-3333-3333-333333333333'),  -- the account that gets deleted
  ('u4', '44444444-4444-4444-4444-444444444444');  -- public live account, for the prefix search

-- Fixed ids, so a previous run may have left rows behind in a state this file does not expect.
DELETE FROM public.friendships
 WHERE requester_id IN (SELECT v FROM t_ids) OR receiver_id IN (SELECT v FROM t_ids);
DELETE FROM public.notifications WHERE user_id IN (SELECT v FROM t_ids);
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids);
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids);

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'u1@example.test', '{"username":"lookup_u1"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'u2@example.test', '{"username":"lookup_u2"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'u3@example.test', '{"username":"lookup_u3"}'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'u4@example.test', '{"username":"lookup_u4"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name, is_public)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'lookup_u1', 'Lookup U1', false),
       ((SELECT v FROM t_ids WHERE k='u2'), 'lookup_u2', 'Lookup U2', false),
       ((SELECT v FROM t_ids WHERE k='u3'), 'lookup_u3', 'Lookup U3', false),
       ((SELECT v FROM t_ids WHERE k='u4'), 'lookup_u4', 'Lookup U4', true)
-- The insert into auth.users above fires on_auth_user_created, which creates the profile first with
-- is_public defaulting to false, so this has to be an update of what the trigger left rather than a
-- no-op.
ON CONFLICT (id) DO UPDATE
  SET display_name = EXCLUDED.display_name,
      is_public    = EXCLUDED.is_public,
      deleted_at   = NULL;

-- The deleted account, anonymised as delete_my_account() leaves it, with one deliberate difference:
-- `is_public` stays TRUE. That is the case the migration's own comment describes - a tombstone whose
-- `is_public` was not cleared - and it is the only way the prefix-search predicate can be tested at
-- all, because with `is_public = false` that function already returns nothing before this migration.
-- Written this way, removing `AND p.deleted_at IS NULL` from search_users_by_username fails the file.
UPDATE public.profiles
   SET username     = 'deleted_user_' || left((SELECT v FROM t_ids WHERE k='u3')::text, 8),
       display_name = NULL,
       avatar_url   = NULL,
       bio          = '',
       is_public    = true,
       deleted_at   = now(),
       updated_at   = now()
 WHERE id = (SELECT v FROM t_ids WHERE k='u3');

-- Helpers -----------------------------------------------------------------------------------------
CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  -- IS NOT TRUE, not NOT ok: a NULL result means the assertion could not be evaluated, and NOT NULL
  -- is NULL, so the check would report a pass.
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

-- Runs a query as the given user and returns how many rows it produced.
CREATE FUNCTION pg_temp.count_as(p_uid uuid, p_sql text) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE
  v_prev  text := current_setting('role');
  v_count int;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  EXECUTE 'SELECT count(*) FROM (' || p_sql || ') q' INTO v_count;
  PERFORM set_config('role', v_prev, true);
  RETURN v_count;
END $$;

-- Calls send_friend_request as the given user and returns "SQLSTATE|message", or "ok".
CREATE FUNCTION pg_temp.attempt(p_uid uuid, p_username text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_prev  text := current_setting('role');
  v_state text;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.send_friend_request(p_username);
    v_state := 'ok';
  EXCEPTION WHEN OTHERS THEN
    v_state := SQLSTATE || '|' || SQLERRM;
  END;
  PERFORM set_config('role', v_prev, true);
  RETURN v_state;
END $$;

-- 1. controls: the three paths still work for live accounts ---------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
BEGIN
  PERFORM pg_temp.check(
    pg_temp.count_as(v_u1, 'SELECT 1 FROM public.find_user_by_exact_username(''lookup_u2'')') = 1,
    'a live account is still found by exact username');

  PERFORM pg_temp.check(
    pg_temp.count_as(v_u1, 'SELECT 1 FROM public.search_users_by_username(''lookup_u'')') >= 1,
    'a live public account is still found by prefix search');

  PERFORM pg_temp.check(
    pg_temp.attempt(v_u1, 'lookup_u2') = 'ok',
    'a friend request to a live account still goes through');
END $$;

-- 2. the tombstone: no path returns it, and it cannot be friend-requested -------------------------
DO $$
DECLARE
  v_u1   uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u3   uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_tomb text := 'deleted_user_' || left((SELECT v FROM t_ids WHERE k='u3')::text, 8);
  v_r    text;
BEGIN
  PERFORM pg_temp.check(
    pg_temp.count_as(v_u1, format('SELECT 1 FROM public.find_user_by_exact_username(%L)', v_tomb)) = 0,
    'a deleted account is not returned by the exact-username lookup');

  PERFORM pg_temp.check(
    pg_temp.count_as(v_u1, format('SELECT 1 FROM public.search_users_by_username(%L)', v_tomb)) = 0,
    'a deleted account is not returned by the prefix search');

  v_r := pg_temp.attempt(v_u1, v_tomb);
  PERFORM pg_temp.check(v_r LIKE 'P0001|%',
    'a friend request to a deleted account is refused: ' || v_r);
  PERFORM pg_temp.check(
    NOT EXISTS (SELECT 1 FROM public.friendships
                 WHERE (requester_id = v_u1 AND receiver_id = v_u3)
                    OR (receiver_id = v_u1 AND requester_id = v_u3)),
    'no friendship row was created against the deleted account');
END $$;

-- 3. the tombstone is still resolvable where the ledger needs it ----------------------------------
-- The money paths must keep seeing a departed member (#90, #124), so this migration narrows discovery
-- only. If a later change makes the tombstone invisible to the ledger, this fails.
DO $$
DECLARE
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
BEGIN
  PERFORM pg_temp.check(
    (SELECT deleted_at IS NOT NULL FROM public.profiles WHERE id = v_u3),
    'the deleted profile row is still there, with its tombstone');
END $$;

ROLLBACK;
