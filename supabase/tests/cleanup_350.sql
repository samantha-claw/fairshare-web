-- [DB] Behavioural tests for #350: the group id is gated, the six foreign keys are indexed, and the
-- duplicate notifications index is gone.
--
-- What it asserts, in order:
--   1. `get_friends_to_invite` refuses a caller who is not in the group, a caller who is a member's
--      friend but not a member, a caller whose membership has ended (`left_at` set), and an
--      authenticated caller with no JWT subject at all - each with the same 42501 its siblings raise;
--   2. it still answers for a member, and answers the *right rows*: a friend outside the group is
--      included, an active group member is excluded, and a friend who has left the group is included
--      again (the exclusion reads `left_at IS NULL`, so an ended membership is not a membership). The
--      assertion is the returned id set and the returned row's own username, not a row count;
--   3. the six foreign key constraints are all found and are of type 'f', and each has a valid,
--      unfiltered index whose key columns are exactly its columns - measured from pg_constraint and
--      pg_index, not from the migration text;
--   4. `notifications.idx_notif_user_unread` is gone and the wider index that covered it is still
--      there, valid, leading with `user_id`.
--
-- WHAT THIS FILE CANNOT DO: prove that a query planner picks the new index, or that any particular
-- statement gets faster. It asserts the objects exist and that the function's behaviour changed where
-- it should and nowhere else. The planner behaviour was checked separately, by hand, on synthetic data.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/cleanup_350.sql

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

-- Calls a statement as a role with a jwt subject, returning 'ok' or "SQLSTATE|message".
-- A NULL p_uid sends `{"sub": null}`: an authenticated caller with no subject, which is what a
-- request whose token carries no sub looks like to auth.uid().
CREATE FUNCTION pg_temp.call_as(p_role text, p_uid uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_prev text := current_setting('role');
  v_out  text;
BEGIN
  PERFORM set_config('role', p_role, true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', p_role)::text, true);
  BEGIN
    EXECUTE p_sql;
    v_out := 'ok';
  EXCEPTION WHEN OTHERS THEN
    v_out := SQLSTATE || '|' || SQLERRM;
  END;
  PERFORM set_config('role', v_prev, true);
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v_out;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.call_as(text, uuid, text) TO authenticated, anon;

-- ── Fixtures ──────────────────────────────────────────────────────────────────────────────
-- owner is in the group; member is in it; friend is the member's friend and not in it; stranger is
-- neither; former was in the group and left; peer is the member's friend and an active member;
-- leaver is the member's friend whose membership has ended.
INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ('c1000000-0000-0000-0000-000000000001', 'owner@example.test', '{"username":"g350_owner"}'),
       ('c1000000-0000-0000-0000-000000000002', 'member@example.test', '{"username":"g350_member"}'),
       ('c1000000-0000-0000-0000-000000000003', 'friend@example.test', '{"username":"g350_friend"}'),
       ('c1000000-0000-0000-0000-000000000004', 'stranger@example.test', '{"username":"g350_stranger"}'),
       ('c1000000-0000-0000-0000-000000000005', 'former@example.test', '{"username":"g350_former"}'),
       ('c1000000-0000-0000-0000-000000000006', 'peer@example.test', '{"username":"g350_peer"}'),
       ('c1000000-0000-0000-0000-000000000008', 'leaver@example.test', '{"username":"g350_leaver"}')
ON CONFLICT (id) DO NOTHING;

-- friendships is a request row with a status; 'accepted' is what get_my_friends() reads.
INSERT INTO public.friendships (requester_id, receiver_id, status)
VALUES ('c1000000-0000-0000-0000-000000000002', 'c1000000-0000-0000-0000-000000000003', 'accepted'),
       ('c1000000-0000-0000-0000-000000000002', 'c1000000-0000-0000-0000-000000000006', 'accepted'),
       ('c1000000-0000-0000-0000-000000000002', 'c1000000-0000-0000-0000-000000000008', 'accepted')
ON CONFLICT DO NOTHING;

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ('d1000000-0000-0000-0000-000000000001', 'g350 group', 'c1000000-0000-0000-0000-000000000001', 'USD')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.group_members (group_id, user_id, role, left_at)
VALUES ('d1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000001', 'owner', NULL),
       ('d1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000002', 'member', NULL),
       ('d1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000006', 'member', NULL),
       ('d1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000005', 'member', now()),
       ('d1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000008', 'member', now())
ON CONFLICT DO NOTHING;

-- ── 1. The gate ────────────────────────────────────────────────────────────────────────────
SELECT pg_temp.check(
  pg_temp.call_as('authenticated', 'c1000000-0000-0000-0000-000000000004',
    'SELECT * FROM public.get_friends_to_invite(''d1000000-0000-0000-0000-000000000001'')')
    LIKE '42501|%no longer a member%',
  'a caller who is not in the group is refused with 42501 and the membership sentence');

SELECT pg_temp.check(
  pg_temp.call_as('authenticated', 'c1000000-0000-0000-0000-000000000003',
    'SELECT * FROM public.get_friends_to_invite(''d1000000-0000-0000-0000-000000000001'')')
    LIKE '42501|%no longer a member%',
  'and so is a caller who is a member''s friend but not a member');

SELECT pg_temp.check(
  pg_temp.call_as('authenticated', 'c1000000-0000-0000-0000-000000000005',
    'SELECT * FROM public.get_friends_to_invite(''d1000000-0000-0000-0000-000000000001'')')
    LIKE '42501|%no longer a member%',
  'and so is a caller whose membership has ended - left_at set is not a membership');

SELECT pg_temp.check(
  pg_temp.call_as('authenticated', NULL,
    'SELECT * FROM public.get_friends_to_invite(''d1000000-0000-0000-0000-000000000001'')')
    LIKE '42501|Not authenticated%',
  'and an authenticated caller with no JWT subject is refused, on the null branch, not the membership one');

SELECT pg_temp.check(
  (SELECT prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'get_friends_to_invite') LIKE '%auth.uid%',
  'the function reads the caller at all, which it did not before');

-- ── 2. A member still gets the right answer ───────────────────────────────────────────────
DO $$
DECLARE
  v_ids     uuid[];
  v_username text;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', 'c1000000-0000-0000-0000-000000000002', 'role', 'authenticated')::text, true);

  SELECT array_agg(friend_id ORDER BY friend_id), min(friend_username) FILTER (WHERE friend_id = 'c1000000-0000-0000-0000-000000000003')
    INTO v_ids, v_username
    FROM public.get_friends_to_invite('d1000000-0000-0000-0000-000000000001');

  PERFORM set_config('role', 'postgres', true);
  PERFORM set_config('request.jwt.claims', '', true);

  -- The friend outside the group and the friend whose membership ended; not the active member.
  PERFORM pg_temp.check(
    v_ids = ARRAY['c1000000-0000-0000-0000-000000000003',
                  'c1000000-0000-0000-0000-000000000008']::uuid[],
    'a member gets exactly the friends who are not active group members (got ' || coalesce(v_ids::text, 'null') || ')');
  PERFORM pg_temp.check(
    NOT ('c1000000-0000-0000-0000-000000000006' = ANY (v_ids)),
    'an active group member is not offered back as an invite candidate');
  PERFORM pg_temp.check(
    'c1000000-0000-0000-0000-000000000008' = ANY (v_ids),
    'a friend whose membership ended is offered again, because the exclusion reads left_at IS NULL');
  PERFORM pg_temp.check(
    v_username = 'g350_friend',
    'the returned row is that friend''s own row, not just the right number of rows (got ' || coalesce(v_username, 'null') || ')');
END $$;

-- ── 3. The six foreign key indexes ─────────────────────────────────────────────────────────
CREATE TEMP TABLE fks (rel regclass, conname text, label text) ON COMMIT DROP;
INSERT INTO fks VALUES
  ('expenses'::regclass,        'expenses_created_by_fkey',        'expenses.created_by'),
  ('settlements'::regclass,     'settlements_created_by_fkey',     'settlements.created_by'),
  ('group_invites'::regclass,   'group_invites_created_by_fkey',   'group_invites.created_by'),
  ('notifications'::regclass,   'notifications_actor_id_fkey',     'notifications.actor_id'),
  ('balances_archive'::regclass,'balances_from_user_fkey',         'balances_archive.from_user'),
  ('balances_archive'::regclass,'balances_to_user_fkey',           'balances_archive.to_user');

-- 3a. Every constraint is found. Without this, the coverage query below drops a constraint that is
-- missing or misspelled through its join and passes while checking nothing.
SELECT pg_temp.check(
  (SELECT count(*) FROM fks f
     JOIN pg_constraint c ON c.conrelid = f.rel AND c.conname = f.conname AND c.contype = 'f') = 6,
  'all six foreign key constraints exist by name and are foreign keys (missing: ' || coalesce((
    SELECT string_agg(f.label, ', ' ORDER BY f.label) FROM fks f
     WHERE NOT EXISTS (SELECT 1 FROM pg_constraint c
                        WHERE c.conrelid = f.rel AND c.conname = f.conname
                          AND c.contype = 'f')), 'none') || ')');

-- 3b. Each has a valid, unfiltered index whose key columns are exactly the constrained columns. A
-- partial index (indpred), an expression index (indexprs), or one that only covers the column through
-- INCLUDE (indnatts beyond the key columns) does not satisfy an FK-wide coverage check.
SELECT pg_temp.check(
  (SELECT count(*) FROM fks f
     JOIN pg_constraint c ON c.conrelid = f.rel AND c.conname = f.conname AND c.contype = 'f'
    WHERE NOT EXISTS (
      SELECT 1 FROM pg_index i
       WHERE i.indrelid = c.conrelid
         AND i.indisvalid
         AND i.indpred IS NULL
         AND i.indexprs IS NULL
         AND i.indnkeyatts = array_length(c.conkey, 1)
         AND i.indnatts = array_length(c.conkey, 1)
         AND (i.indkey::int2[])[0:array_length(c.conkey, 1) - 1] = c.conkey)) = 0,
  'every one of the six foreign keys has a valid, unfiltered index leading with its columns');

-- ── 4. The duplicate notifications index ──────────────────────────────────────────────────
SELECT pg_temp.check(
  (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public'
     AND tablename = 'notifications' AND indexname = 'idx_notif_user_unread') = 0,
  'the narrower unread index is gone');

SELECT pg_temp.check(
  (SELECT count(*) FROM pg_index i
     JOIN pg_class ic ON ic.oid = i.indexrelid
     JOIN pg_class tc ON tc.oid = i.indrelid
    WHERE tc.relname = 'notifications' AND ic.relname = 'idx_notifications_user_unread'
      AND i.indisvalid AND (i.indkey::int2[])[0] = (
        SELECT attnum FROM pg_attribute
         WHERE attrelid = 'public.notifications'::regclass AND attname = 'user_id')) = 1,
  'the wider unread index that covered it is still there, valid, leading with user_id');

ROLLBACK;
