-- [DB] Behavioural tests for transferring ownership of a group (#252).
--
-- The owner's decision: a full in-app flow. The owner picks an active member - not deleted, not someone
-- who has left - hands them the group through one RPC with a confirmation, and afterwards can leave or
-- delete their account normally. The transfer demotes the old owner's membership row immediately, so
-- CANNOT_DELETE_OWNS_GROUPS stops applying to them, and it records the change in `activity_log`.
--
-- This file pins, in this order:
--
--   every refusal, and that each one leaves ownership exactly where it was;
--   the transfer itself: `groups.owner_id`, both membership rows, one activity row, and no notification;
--   the nullable display name, which the function returns as NULL rather than inventing a fallback;
--   that the old owner no longer holds an owner-role membership row, which is what unblocks deleting
--     their account;
--   the picker's data, so the settings screen and the action cannot disagree about eligibility.
--
-- Before `20261212320000_transfer_group_ownership.sql` there is no function at all, so every block here
-- fails. The refusals were also proved to bite individually: each guard was removed from the function on
-- a live chain and the matching assertion failed with its own sentence.
--
-- Every call runs as a real role with a real JWT claim. The file runs inside one transaction and rolls
-- back.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/transfer_group_ownership.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job.

\set ON_ERROR_STOP on
BEGIN;

-- Fixtures -----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', '11111111-1111-1111-1111-111111111111'),  -- owner of g1
  ('u2', '22222222-2222-2222-2222-222222222222'),  -- active member, has a display name, receives it
  ('u3', '33333333-3333-3333-3333-333333333333'),  -- active member, display name NULL
  ('u4', '44444444-4444-4444-4444-444444444444'),  -- member who left
  ('u5', '55555555-5555-5555-5555-555555555555'),  -- member whose account is deleted
  ('u6', '66666666-6666-6666-6666-666666666666'),  -- active member of another group only
  ('g1', '77777777-7777-7777-7777-777777777777'),
  ('g2', '88888888-8888-8888-8888-888888888888');

DELETE FROM public.activity_log WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2'));
DELETE FROM public.group_members WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2'));
DELETE FROM public.notifications WHERE user_id IN (SELECT v FROM t_ids WHERE k <> 'g1' AND k <> 'g2');
DELETE FROM public.groups WHERE id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2'));
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k <> 'g1' AND k <> 'g2');
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k <> 'g1' AND k <> 'g2');

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'o1@example.test', '{"username":"own_u1"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'o2@example.test', '{"username":"own_u2"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'o3@example.test', '{"username":"own_u3"}'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'o4@example.test', '{"username":"own_u4"}'),
       ((SELECT v FROM t_ids WHERE k='u5'), 'o5@example.test', '{"username":"own_u5"}'),
       ((SELECT v FROM t_ids WHERE k='u6'), 'o6@example.test', '{"username":"own_u6"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'own_u1', 'Owner One'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'own_u2', 'Member Two'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'own_u3', NULL),
       ((SELECT v FROM t_ids WHERE k='u4'), 'own_u4', 'Left Four'),
       ((SELECT v FROM t_ids WHERE k='u5'), 'own_u5', 'Deleted Five'),
       ((SELECT v FROM t_ids WHERE k='u6'), 'own_u6', 'Other Six')
ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name, deleted_at = NULL;

INSERT INTO public.groups (id, name, owner_id, currency, invite_token)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Transfer group', (SELECT v FROM t_ids WHERE k='u1'),
        'EGP', gen_random_uuid()),
       ((SELECT v FROM t_ids WHERE k='g2'), 'Other group', (SELECT v FROM t_ids WHERE k='u6'),
        'EGP', gen_random_uuid());

INSERT INTO public.group_members (group_id, user_id, role, joined_at, left_at)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner',
        now() - interval '60 days', NULL),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member',
        now() - interval '50 days', NULL),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u3'), 'member',
        now() - interval '50 days', NULL),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u4'), 'member',
        now() - interval '50 days', now() - interval '5 days'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u5'), 'member',
        now() - interval '50 days', NULL),
       ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u6'), 'owner',
        now() - interval '50 days', NULL);

-- u5's account is deleted, anonymised as delete_my_account() leaves it. The membership row stays: that
-- is the state a transfer must refuse.
UPDATE public.profiles
   SET username     = 'deleted_user_' || left(id::text, 8),
       display_name = NULL,
       is_public    = false,
       deleted_at   = now(),
       updated_at   = now()
 WHERE id = (SELECT v FROM t_ids WHERE k='u5');

-- Helpers -----------------------------------------------------------------------------------------
CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

-- Calls transfer_group_ownership as the given user and returns "ok|group|new|username|display", where a
-- NULL display name prints as <null>, or "SQLSTATE|message" on refusal.
CREATE FUNCTION pg_temp.transfer_as(p_uid uuid, p_group uuid, p_target uuid) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_prev text := current_setting('role');
  v_row  record;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  IF p_uid IS NULL THEN
    PERFORM set_config('request.jwt.claims', '{}', true);
  ELSE
    PERFORM set_config('request.jwt.claims',
      json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  END IF;
  BEGIN
    SELECT * INTO v_row FROM public.transfer_group_ownership(p_group, p_target);
    PERFORM set_config('role', v_prev, true);
    RETURN 'ok|' || v_row.group_id || '|' || v_row.new_owner_id || '|' || v_row.new_owner_username
           || '|' || coalesce(v_row.new_owner_display_name, '<null>');
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('role', v_prev, true);
    RETURN SQLSTATE || '|' || SQLERRM;
  END;
END $$;

-- Calls group_transfer_candidates as the given user and returns "ok|<ids sorted>", or "SQLSTATE|message".
CREATE FUNCTION pg_temp.candidates_as(p_uid uuid, p_group uuid) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_prev text := current_setting('role');
  v_ids  text;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  BEGIN
    SELECT string_agg(c.id::text, ',' ORDER BY c.id::text) INTO v_ids
      FROM public.group_transfer_candidates(p_group) c;
    PERFORM set_config('role', v_prev, true);
    RETURN 'ok|' || coalesce(v_ids, '<none>');
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('role', v_prev, true);
    RETURN SQLSTATE || '|' || SQLERRM;
  END;
END $$;

-- The state that must not move while a refusal is being tested.
CREATE FUNCTION pg_temp.owner_of(p_group uuid) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', pg_temp AS $$
  SELECT owner_id FROM public.groups WHERE id = p_group;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.owner_of(uuid) TO authenticated, anon;

CREATE FUNCTION pg_temp.role_of(p_group uuid, p_user uuid) RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', pg_temp AS $$
  SELECT coalesce((SELECT role::text FROM public.group_members
                    WHERE group_id = p_group AND user_id = p_user), 'none');
$$;
GRANT EXECUTE ON FUNCTION pg_temp.role_of(uuid, uuid) TO authenticated, anon;

-- 1. the grants, and that an anon caller never reaches the body ------------------------------------
DO $$
BEGIN
  PERFORM pg_temp.check(
    has_function_privilege('authenticated', 'public.transfer_group_ownership(uuid, uuid)', 'EXECUTE'),
    'authenticated holds EXECUTE on the transfer');
  PERFORM pg_temp.check(
    NOT has_function_privilege('anon', 'public.transfer_group_ownership(uuid, uuid)', 'EXECUTE'),
    'anon holds no EXECUTE on the transfer');
  PERFORM pg_temp.check(
    NOT has_function_privilege('anon', 'public.group_transfer_candidates(uuid)', 'EXECUTE'),
    'anon holds no EXECUTE on the candidate list');
  PERFORM pg_temp.check(
    EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
             WHERE t.typname = 'activity_action' AND e.enumlabel = 'ownership_transferred'),
    'activity_action carries the ownership_transferred value');
END $$;

-- 2. every refusal, and ownership does not move for any of them ------------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_u4 uuid := (SELECT v FROM t_ids WHERE k='u4');
  v_u5 uuid := (SELECT v FROM t_ids WHERE k='u5');
  v_u6 uuid := (SELECT v FROM t_ids WHERE k='u6');
  v_r  text;
  v_activity_before int;
BEGIN
  -- Fixture inserts fire the group's own triggers (group_created, member_added), so the refusal check
  -- is a before-and-after count rather than "the log is empty".
  SELECT count(*) INTO v_activity_before FROM public.activity_log WHERE group_id = v_g1;

  v_r := pg_temp.transfer_as(v_u2, v_g1, v_u3);
  PERFORM pg_temp.check(v_r LIKE '42501|NOT_GROUP_OWNER%',
    'a member who is not the owner cannot transfer: ' || v_r);

  v_r := pg_temp.transfer_as(v_u6, v_g1, v_u2);
  PERFORM pg_temp.check(v_r LIKE '42501|NOT_GROUP_OWNER%',
    'someone outside the group cannot transfer it: ' || v_r);

  v_r := pg_temp.transfer_as(NULL, v_g1, v_u2);
  PERFORM pg_temp.check(v_r LIKE '42501|NO_SUCH_GROUP%',
    'an unauthenticated caller gets no existence signal: ' || v_r);

  v_r := pg_temp.transfer_as(v_u1, v_g1, v_u1);
  PERFORM pg_temp.check(v_r LIKE '23514|CANNOT_TRANSFER_TO_SELF%',
    'the owner cannot transfer to themselves: ' || v_r);

  v_r := pg_temp.transfer_as(v_u1, v_g1, v_u4);
  PERFORM pg_temp.check(v_r LIKE '23514|CANNOT_TRANSFER_TO_NON_MEMBER%',
    'a member who has left is not eligible: ' || v_r);

  v_r := pg_temp.transfer_as(v_u1, v_g1, v_u5);
  PERFORM pg_temp.check(v_r LIKE '23514|CANNOT_TRANSFER_TO_DELETED_ACCOUNT%',
    'a deleted account is not eligible: ' || v_r);

  v_r := pg_temp.transfer_as(v_u1, v_g1, v_u6);
  PERFORM pg_temp.check(v_r LIKE '23514|CANNOT_TRANSFER_TO_NON_MEMBER%',
    'someone outside the group is not eligible: ' || v_r);

  PERFORM pg_temp.check(pg_temp.owner_of(v_g1) = v_u1,
    'ownership did not move for any refusal');
  PERFORM pg_temp.check(pg_temp.role_of(v_g1, v_u1) = 'owner',
    'the owner still holds the owner role after the refusals');
  PERFORM pg_temp.check(
    (SELECT count(*) FROM public.activity_log WHERE group_id = v_g1) = v_activity_before,
    'no activity row was written by a refused transfer');
  PERFORM pg_temp.check(
    NOT EXISTS (SELECT 1 FROM public.activity_log
                 WHERE group_id = v_g1 AND action = 'ownership_transferred'),
    'no transfer event was recorded by a refused transfer');
END $$;

-- 3. the transfer itself ---------------------------------------------------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_r  text;
  v_log record;
  v_notifications_before int;
BEGIN
  SELECT count(*) INTO v_notifications_before FROM public.notifications;

  v_r := pg_temp.transfer_as(v_u1, v_g1, v_u2);
  PERFORM pg_temp.check(v_r = 'ok|' || v_g1 || '|' || v_u2 || '|own_u2|Member Two',
    'the transfer returns the confirmed server data, display name included: ' || v_r);

  PERFORM pg_temp.check(pg_temp.owner_of(v_g1) = v_u2, 'groups.owner_id is the new owner');
  PERFORM pg_temp.check(pg_temp.role_of(v_g1, v_u2) = 'owner',
    'the new owner''s membership row says owner');
  PERFORM pg_temp.check(pg_temp.role_of(v_g1, v_u1) = 'member',
    'the old owner''s membership row was demoted immediately');

  PERFORM pg_temp.check(
    (SELECT count(*) FROM public.group_members WHERE group_id = v_g1 AND role = 'owner') = 1,
    'the group has exactly one owner-role membership row');

  PERFORM pg_temp.check(
    NOT EXISTS (SELECT 1 FROM public.group_members WHERE user_id = v_u1 AND role = 'owner'),
    'the old owner no longer holds an owner-role row, so CANNOT_DELETE_OWNS_GROUPS stops applying');

  PERFORM pg_temp.check(
    (SELECT count(*) FROM public.group_members WHERE group_id = v_g1 AND user_id = v_u1
      AND left_at IS NULL) = 1,
    'the old owner is still an active member, not removed');

  SELECT * INTO v_log FROM public.activity_log
   WHERE group_id = v_g1 AND action = 'ownership_transferred';
  PERFORM pg_temp.check(v_log.user_id = v_u1,
    'the activity row names the old owner as the actor');
  -- Both sides by name, not only by id: a renderer must be able to say "from <old owner>" without a
  -- lookup that fails once they leave the group.
  PERFORM pg_temp.check(v_log.metadata->>'new_owner_id' = v_u2::text
                        AND v_log.metadata->>'old_owner_id' = v_u1::text
                        AND v_log.metadata->>'new_owner_username' = 'own_u2'
                        AND v_log.metadata->>'new_owner_display_name' = 'Member Two'
                        AND v_log.metadata->>'old_owner_username' = 'own_u1'
                        AND v_log.metadata->>'old_owner_display_name' = 'Owner One',
    'the activity row names both sides, ids and names: ' || v_log.metadata::text);

  PERFORM pg_temp.check(
    (SELECT count(*) FROM public.notifications) = v_notifications_before,
    'no notification was written by the transfer');
END $$;

-- 4. a NULL display name comes back as NULL, not as an invented fallback ---------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_r  text;
BEGIN
  v_r := pg_temp.transfer_as(v_u2, v_g1, v_u3);
  PERFORM pg_temp.check(v_r = 'ok|' || v_g1 || '|' || v_u3 || '|own_u3|<null>',
    'a NULL display name is returned as NULL, with the username alongside: ' || v_r);
END $$;

-- 5. the picker's data -----------------------------------------------------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_r  text;
BEGIN
  -- u3 owns the group at this point, after block 4.
  -- u3 owns the group at this point. u1 and u2 are both ordinary active members now, so both are
  -- eligible; u3 is the caller, u4 has left, u5 is deleted and u6 was never in this group.
  v_r := pg_temp.candidates_as(v_u3, v_g1);
  PERFORM pg_temp.check(v_r = 'ok|' || v_u1 || ',' || v_u2,
    'the picker offers exactly the active, non-deleted members other than the caller: ' || v_r);

  v_r := pg_temp.candidates_as(v_u2, v_g1);
  PERFORM pg_temp.check(v_r LIKE '42501|NOT_GROUP_OWNER%',
    'a non-owner cannot read the candidate list: ' || v_r);
END $$;

ROLLBACK;
