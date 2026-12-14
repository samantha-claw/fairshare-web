-- [DB] Behavioural tests for add_member_to_group's re-add path, which #250 decided and this pins.
--
-- What this pins, and why it exists:
--
--   #250 found that a comment in `20261212190000_group_members_soft_leave.sql` described the wrong
--   mechanism for a real consequence. The comment said a group owner could undo a leave by updating
--   `group_members` from the client, through `members_update_owner_roles`. That policy is inert:
--   `authenticated` holds SELECT and INSERT on the table, no UPDATE, so the direct door is shut.
--   The consequence is still reachable, by a different door: `add_member_to_group` is SECURITY
--   DEFINER, owner-only, granted to `authenticated`, and when the owner adds a friend who has left,
--   it clears `left_at` on the row they left behind instead of inserting a second one. Nothing in
--   the chain is FORCE ROW LEVEL SECURITY, so the definer body is not stopped by the inert policy.
--
--   Nothing pinned that before this file. A behaviour with no test changes silently, and this one is
--   load-bearing for a comment that a future reader will trust.
--
-- Re-addability is decided, not open. The owner's decision on #250: a departed member can come back if
-- they are added or invited again, on the condition that their account is not deleted or anonymised,
-- and their membership reactivates on the same row with `left_at = NULL` so their expense history
-- stays intact. This file pins the allowed half of that; the condition is a guard added by
-- `20261212310000_rejoin_requires_live_account.sql` and pinned by
-- `supabase/tests/rejoin_requires_live_account.sql`, which is where a deleted account is refused by
-- both doors. The two files are a pair: this one would still pass if the condition were dropped, and
-- that one would still pass if re-adds were refused outright.
--
-- Every assertion runs as a real role with a real JWT claim, in both directions: the owner path that
-- is allowed, and the guards that must still refuse. The whole file runs inside one transaction and
-- rolls back.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/add_member_to_group_re_add.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job.
--
-- It needs the Supabase auth helpers (auth.uid() reading request.jwt.claims), the roles anon,
-- authenticated and service_role, and EXECUTE for authenticated on public.add_member_to_group,
-- which `20261211140000_revoke_public_execute.sql:51` grants.

\set ON_ERROR_STOP on
BEGIN;

-- Fixtures -----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', '11111111-1111-1111-1111-111111111111'),  -- owner of g1, friends with u2 and u3
  ('u2', '22222222-2222-2222-2222-222222222222'),  -- friend, was a member, left: the re-add target
  ('u3', '33333333-3333-3333-3333-333333333333'),  -- friend, never joined: the insert path
  ('u4', '44444444-4444-4444-4444-444444444444'),  -- not a friend: guard 5
  ('g1', '55555555-5555-5555-5555-555555555555');

-- Start from a clean slate: the ids are fixed, so a previous run may have left rows behind in a
-- state this file does not expect.
DELETE FROM public.group_members WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.friendships
 WHERE requester_id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3','u4'))
    OR receiver_id  IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3','u4'));
DELETE FROM public.groups WHERE id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3','u4'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3','u4'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'u1@example.test', '{"username":"readd_u1"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'u2@example.test', '{"username":"readd_u2"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'u3@example.test', '{"username":"readd_u3"}'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'u4@example.test', '{"username":"readd_u4"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'readd_u1', 'Readd U1'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'readd_u2', 'Readd U2'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'readd_u3', 'Readd U3'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'readd_u4', 'Readd U4')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.groups (id, name, owner_id, currency, invite_token)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Re-add group', (SELECT v FROM t_ids WHERE k='u1'),
        'EGP', gen_random_uuid())
ON CONFLICT (id) DO NOTHING;

-- u1 owns the group. u2's row is the one this file is about: a member who left ten days ago.
INSERT INTO public.group_members (group_id, user_id, role, joined_at, left_at)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner',
        now() - interval '30 days', NULL),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member',
        now() - interval '40 days', now() - interval '10 days')
ON CONFLICT DO NOTHING;

INSERT INTO public.friendships (requester_id, receiver_id, status)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), (SELECT v FROM t_ids WHERE k='u2'), 'accepted'),
       ((SELECT v FROM t_ids WHERE k='u1'), (SELECT v FROM t_ids WHERE k='u3'), 'accepted')
ON CONFLICT DO NOTHING;

-- Helpers -----------------------------------------------------------------------------------------
-- Calls add_member_to_group as the given role and user, and returns "SQLSTATE|message", or "ok"
-- when the call went through.
CREATE FUNCTION pg_temp.attempt(p_role text, p_uid uuid, p_group uuid, p_target uuid) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_prev  text := current_setting('role');
  v_state text;
BEGIN
  PERFORM set_config('role', p_role, true);
  IF p_uid IS NULL THEN
    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM set_config('request.jwt.claims', '{}', true);
  ELSE
    PERFORM set_config('request.jwt.claims',
      json_build_object('sub', p_uid, 'role', p_role)::text, true);
  END IF;
  BEGIN
    PERFORM public.add_member_to_group(p_group, p_target);
    v_state := 'ok';
  EXCEPTION WHEN OTHERS THEN
    v_state := SQLSTATE || '|' || SQLERRM;
  END;
  PERFORM set_config('role', v_prev, true);
  RETURN v_state;
END $$;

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

-- Reads the membership row as the migration role, so the assertion does not depend on the table
-- grants it is describing. Returns "none", or "id|left_at_state|joined_at|role|rows" for the user,
-- where left_at_state is "NULL" when the membership is active and "SET" when it has ended.
CREATE FUNCTION pg_temp.member_row(p_group uuid, p_user uuid) RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', pg_temp AS $$
  SELECT coalesce(
    (SELECT id::text || '|' || CASE WHEN left_at IS NULL THEN 'NULL' ELSE 'SET' END || '|'
            || joined_at::text || '|'
            || role::text || '|' || (SELECT count(*) FROM public.group_members
                                      WHERE group_id = p_group AND user_id = p_user)::text
       FROM public.group_members
      WHERE group_id = p_group AND user_id = p_user
      LIMIT 1),
    'none');
$$;
GRANT EXECUTE ON FUNCTION pg_temp.member_row(uuid, uuid) TO authenticated, anon;

-- 1. the two doors: the policy is inert, the RPC is not -------------------------------------------
-- This is the pair #250's comment got half right. The direct UPDATE is impossible; the RPC below is
-- why the consequence survives anyway.
DO $$
BEGIN
  PERFORM pg_temp.check(
    NOT has_table_privilege('authenticated', 'public.group_members', 'UPDATE'),
    'authenticated holds no UPDATE on group_members, so members_update_owner_roles is inert');

  PERFORM pg_temp.check(
    (SELECT prosecdef FROM pg_proc WHERE proname = 'add_member_to_group'
       AND pronamespace = 'public'::regnamespace),
    'add_member_to_group is SECURITY DEFINER, so its body is not stopped by the table grants');

  PERFORM pg_temp.check(
    has_function_privilege('authenticated', 'public.add_member_to_group(uuid, uuid)', 'EXECUTE'),
    'authenticated holds EXECUTE on add_member_to_group: the door the consequence uses');

  PERFORM pg_temp.check(
    NOT (SELECT relforcerowsecurity FROM pg_class WHERE oid = 'public.group_members'::regclass),
    'group_members is not FORCE ROW LEVEL SECURITY, so the definer body runs unrestricted');

  PERFORM pg_temp.check(
    NOT has_function_privilege('anon', 'public.add_member_to_group(uuid, uuid)', 'EXECUTE'),
    'anon holds no EXECUTE on add_member_to_group');
END $$;

-- 2. the re-add: the row is reused and left_at is cleared -----------------------------------------
DO $$
DECLARE
  v_g1    uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u1    uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2    uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_before text := pg_temp.member_row(v_g1, v_u2);
  v_after  text;
  v_r      text;
  v_left   text;
BEGIN
  PERFORM pg_temp.check(split_part(v_before, '|', 2) = 'SET', 'u2 starts departed: ' || v_before);

  v_r := pg_temp.attempt('authenticated', v_u1, v_g1, v_u2);
  PERFORM pg_temp.check(v_r = 'ok', 'the owner re-adds a departed friend: ' || v_r);

  v_after := pg_temp.member_row(v_g1, v_u2);
  PERFORM pg_temp.check(split_part(v_after, '|', 1) = split_part(v_before, '|', 1),
    'the same membership row is reused, not replaced: ' || v_before || ' -> ' || v_after);
  PERFORM pg_temp.check(split_part(v_after, '|', 2) = 'NULL',
    'left_at is cleared by the re-add: ' || v_after);
  PERFORM pg_temp.check(split_part(v_after, '|', 4) = 'member',
    'the role is member after the re-add: ' || v_after);
  PERFORM pg_temp.check(split_part(v_after, '|', 5) = '1',
    'exactly one row for the pair, so no duplicate was inserted: ' || v_after);

  -- joined_at moves to the re-add, which is what makes the row read as an active membership again.
  PERFORM pg_temp.check(
    (SELECT joined_at > now() - interval '1 minute' FROM public.group_members
      WHERE group_id = v_g1 AND user_id = v_u2),
    'joined_at moves forward to the re-add');
END $$;

-- 3. guard 3: only the owner can re-add -----------------------------------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_r  text;
BEGIN
  -- Put u2 back into the departed state this guard is tested against, as the migration role.
  UPDATE public.group_members SET left_at = now() - interval '10 days'
   WHERE group_id = v_g1 AND user_id = v_u2;

  -- u3 is a friend of the owner but not a member of this group, so this is guard 3, not guard 6.
  v_r := pg_temp.attempt('authenticated', v_u3, v_g1, v_u2);
  PERFORM pg_temp.check(v_r LIKE 'P0001|Only the group owner can add members.%',
    'a non-owner cannot re-add a departed member: ' || v_r);
  PERFORM pg_temp.check(split_part(pg_temp.member_row(v_g1, v_u2), '|', 2) = 'SET',
    'u2 is still departed after the non-owner attempt: ' || pg_temp.member_row(v_g1, v_u2));
END $$;

-- 4. guard 5: the target must be a friend ---------------------------------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u4 uuid := (SELECT v FROM t_ids WHERE k='u4');
  v_r  text;
BEGIN
  v_r := pg_temp.attempt('authenticated', v_u1, v_g1, v_u4);
  PERFORM pg_temp.check(v_r LIKE 'P0001|You can only add your friends to the group.%',
    'a non-friend is refused even for the owner: ' || v_r);
  PERFORM pg_temp.check(pg_temp.member_row(v_g1, v_u4) = 'none',
    'no row was created for the non-friend');
END $$;

-- 5. the insert path still exists, and guard 6 still refuses a second add --------------------------
-- Without this block, block 2 could pass against an implementation that only ever updates.
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_r  text;
BEGIN
  v_r := pg_temp.attempt('authenticated', v_u1, v_g1, v_u3);
  PERFORM pg_temp.check(v_r = 'ok', 'the owner adds a friend who never joined: ' || v_r);
  PERFORM pg_temp.check(pg_temp.member_row(v_g1, v_u3) LIKE '%|NULL|%|member|1',
    'a first-time add inserts one active row: ' || pg_temp.member_row(v_g1, v_u3));

  v_r := pg_temp.attempt('authenticated', v_u1, v_g1, v_u3);
  PERFORM pg_temp.check(v_r LIKE 'P0001|User is already a member of this group.%',
    'adding an active member again is refused: ' || v_r);
END $$;

-- 6. anon cannot reach the function at all --------------------------------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_r  text;
BEGIN
  UPDATE public.group_members SET left_at = now() - interval '10 days'
   WHERE group_id = v_g1 AND user_id = v_u2;

  v_r := pg_temp.attempt('anon', NULL, v_g1, v_u2);
  PERFORM pg_temp.check(v_r LIKE '42501|permission denied%',
    'an anon caller is refused at the grant layer: ' || v_r);
  PERFORM pg_temp.check(split_part(pg_temp.member_row(v_g1, v_u2), '|', 2) = 'SET',
    'u2 is still departed after the anon attempt: ' || pg_temp.member_row(v_g1, v_u2));
END $$;

ROLLBACK;
