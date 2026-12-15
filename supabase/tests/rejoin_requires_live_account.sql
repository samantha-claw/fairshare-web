-- [DB] Behavioural tests for #250's re-add rule: a departed member can come back, a deleted account
-- cannot.
--
-- The decision, in the owner's words: a member who left may return if they are added or invited again,
-- on the condition that their account is not deleted or anonymised; their membership reactivates on the
-- same row with `left_at = NULL`, so their expense history stays intact and no second row appears.
--
-- So this file pins two things at once, and it needs both to be worth anything:
--
--   the same-row reactivation still happens for a live account, by both doors (owner adds, invite link)
--   a tombstoned account is refused by both doors, with `23514 CANNOT_ADD_DELETED_ACCOUNT`, and its
--   membership row stays departed
--
-- Before `20261212310000_rejoin_requires_live_account.sql` the two tombstone blocks fail: both doors
-- cleared `left_at` on a deleted account's row. That is how they were proved able to bite.
--
-- Every call runs as a real role with a real JWT claim. The file runs inside one transaction and rolls
-- back, so it leaves nothing behind.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/rejoin_requires_live_account.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job.

\set ON_ERROR_STOP on
BEGIN;

-- Fixtures -----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', '11111111-1111-1111-1111-111111111111'),  -- owner of g1
  ('u2', '22222222-2222-2222-2222-222222222222'),  -- departed live member, re-added by the owner
  ('u3', '33333333-3333-3333-3333-333333333333'),  -- departed live member, rejoins by invite link
  ('u4', '44444444-4444-4444-4444-444444444444'),  -- departed member whose account is deleted
  ('u5', '55555555-5555-5555-5555-555555555555'),  -- departed member whose account is deleted, invite
  ('g1', '66666666-6666-6666-6666-666666666666');

DELETE FROM public.group_members WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.friendships
 WHERE requester_id IN (SELECT v FROM t_ids WHERE k <> 'g1')
    OR receiver_id  IN (SELECT v FROM t_ids WHERE k <> 'g1');
DELETE FROM public.groups WHERE id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k <> 'g1');
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k <> 'g1');

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'r1@example.test', '{"username":"rejoin_u1"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'r2@example.test', '{"username":"rejoin_u2"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'r3@example.test', '{"username":"rejoin_u3"}'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'r4@example.test', '{"username":"rejoin_u4"}'),
       ((SELECT v FROM t_ids WHERE k='u5'), 'r5@example.test', '{"username":"rejoin_u5"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'rejoin_u1', 'Rejoin U1'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'rejoin_u2', 'Rejoin U2'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'rejoin_u3', 'Rejoin U3'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'rejoin_u4', 'Rejoin U4'),
       ((SELECT v FROM t_ids WHERE k='u5'), 'rejoin_u5', 'Rejoin U5')
ON CONFLICT (id) DO UPDATE SET deleted_at = NULL;

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Rejoin group', (SELECT v FROM t_ids WHERE k='u1'),
        'EGP');

-- #34: invite links are rows in public.group_invites now, and the plaintext is never readable back, so
-- one is minted here with a token this file holds. The join door presents it.
CREATE TEMP TABLE t_invite (group_id uuid PRIMARY KEY, token uuid);
INSERT INTO t_invite
VALUES ((SELECT v FROM t_ids WHERE k='g1'), '88888888-8888-8888-8888-888888888888');
INSERT INTO public.group_invites (group_id, token_hash, created_by, expires_at)
SELECT i.group_id, sha256(convert_to(i.token::text, 'utf8')), g.owner_id, now() + interval '7 days'
FROM t_invite i JOIN public.groups g ON g.id = i.group_id;

-- Four departed memberships, one per case, each keeping the id this file will compare against.
INSERT INTO public.group_members (group_id, user_id, role, joined_at, left_at)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner',
        now() - interval '60 days', NULL),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member',
        now() - interval '50 days', now() - interval '10 days'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u3'), 'member',
        now() - interval '50 days', now() - interval '10 days'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u4'), 'member',
        now() - interval '50 days', now() - interval '10 days'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u5'), 'member',
        now() - interval '50 days', now() - interval '10 days');

-- u2 and u4 are the owner's friends, which is what the add path requires.
INSERT INTO public.friendships (requester_id, receiver_id, status)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), (SELECT v FROM t_ids WHERE k='u2'), 'accepted'),
       ((SELECT v FROM t_ids WHERE k='u1'), (SELECT v FROM t_ids WHERE k='u4'), 'accepted');

-- u4 and u5 are anonymised exactly as delete_my_account() leaves a profile.
UPDATE public.profiles
   SET username     = 'deleted_user_' || left(id::text, 8),
       display_name = NULL,
       avatar_url   = NULL,
       bio          = '',
       is_public    = false,
       deleted_at   = now(),
       updated_at   = now()
 WHERE id IN ((SELECT v FROM t_ids WHERE k='u4'), (SELECT v FROM t_ids WHERE k='u5'));

-- Helpers -----------------------------------------------------------------------------------------
CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  -- IS NOT TRUE, not NOT ok: a NULL result means the assertion could not be evaluated.
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

-- The minted invite's token, read as the migration role: the call below runs as authenticated, which
-- cannot read a temporary table it does not own.
CREATE FUNCTION pg_temp.invite_token(p_group uuid) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', pg_temp AS $$
  SELECT token FROM t_invite WHERE group_id = p_group;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.invite_token(uuid) TO authenticated;

-- Calls add_member_to_group (p_fn = 'add') or join_group_securely ('join') as the given user.
CREATE FUNCTION pg_temp.attempt(p_fn text, p_uid uuid, p_group uuid, p_target uuid) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_prev  text := current_setting('role');
  v_state text;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  BEGIN
    IF p_fn = 'add' THEN
      PERFORM public.add_member_to_group(p_group, p_target);
    ELSE
      PERFORM public.join_group_securely(p_group,
        pg_temp.invite_token(p_group));
    END IF;
    v_state := 'ok';
  EXCEPTION WHEN OTHERS THEN
    v_state := SQLSTATE || '|' || SQLERRM;
  END;
  PERFORM set_config('role', v_prev, true);
  RETURN v_state;
END $$;

-- The membership row as the migration role: "none", or "id|left_at_state|rows".
CREATE FUNCTION pg_temp.member_row(p_group uuid, p_user uuid) RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', pg_temp AS $$
  SELECT coalesce(
    (SELECT id::text || '|' || CASE WHEN left_at IS NULL THEN 'NULL' ELSE 'SET' END || '|'
            || (SELECT count(*) FROM public.group_members
                 WHERE group_id = p_group AND user_id = p_user)::text
       FROM public.group_members
      WHERE group_id = p_group AND user_id = p_user
      LIMIT 1),
    'none');
$$;
GRANT EXECUTE ON FUNCTION pg_temp.member_row(uuid, uuid) TO authenticated, anon;

-- 1. a departed live member is re-added by the owner, on the same row ------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_before text := pg_temp.member_row(v_g1, v_u2);
  v_after  text;
  v_r      text;
BEGIN
  PERFORM pg_temp.check(split_part(v_before, '|', 2) = 'SET', 'u2 starts departed: ' || v_before);
  v_r := pg_temp.attempt('add', v_u1, v_g1, v_u2);
  PERFORM pg_temp.check(v_r = 'ok', 'the owner re-adds a departed live friend: ' || v_r);
  v_after := pg_temp.member_row(v_g1, v_u2);
  PERFORM pg_temp.check(split_part(v_after, '|', 1) = split_part(v_before, '|', 1),
    'the same membership row is reused: ' || v_before || ' -> ' || v_after);
  PERFORM pg_temp.check(split_part(v_after, '|', 2) = 'NULL' AND split_part(v_after, '|', 3) = '1',
    'left_at is cleared and there is exactly one row: ' || v_after);
END $$;

-- 2. a departed live member rejoins by invite link, on the same row --------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_before text := pg_temp.member_row(v_g1, v_u3);
  v_after  text;
  v_r      text;
BEGIN
  v_r := pg_temp.attempt('join', v_u3, v_g1, NULL);
  PERFORM pg_temp.check(v_r = 'ok', 'a departed live member rejoins by invite link: ' || v_r);
  v_after := pg_temp.member_row(v_g1, v_u3);
  PERFORM pg_temp.check(split_part(v_after, '|', 1) = split_part(v_before, '|', 1),
    'the same membership row is reused on rejoin: ' || v_before || ' -> ' || v_after);
  PERFORM pg_temp.check(split_part(v_after, '|', 2) = 'NULL',
    'left_at is cleared on rejoin: ' || v_after);
END $$;

-- 3. a deleted account is not re-added by the owner ------------------------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u4 uuid := (SELECT v FROM t_ids WHERE k='u4');
  v_r  text;
BEGIN
  v_r := pg_temp.attempt('add', v_u1, v_g1, v_u4);
  PERFORM pg_temp.check(v_r LIKE '23514|CANNOT_ADD_DELETED_ACCOUNT%',
    'a deleted account cannot be re-added by the owner: ' || v_r);
  PERFORM pg_temp.check(split_part(pg_temp.member_row(v_g1, v_u4), '|', 2) = 'SET',
    'its membership row stays departed: ' || pg_temp.member_row(v_g1, v_u4));
END $$;

-- 4. a deleted account cannot revive its own membership with a valid invite token -------------------
-- The token is the case that needs no friendship: a deleted account's access token stays valid until it
-- expires, so this door is reachable for as long as that token lives.
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u5 uuid := (SELECT v FROM t_ids WHERE k='u5');
  v_r  text;
BEGIN
  v_r := pg_temp.attempt('join', v_u5, v_g1, NULL);
  PERFORM pg_temp.check(v_r LIKE '23514|CANNOT_ADD_DELETED_ACCOUNT%',
    'a deleted account cannot rejoin with a valid invite token: ' || v_r);
  PERFORM pg_temp.check(split_part(pg_temp.member_row(v_g1, v_u5), '|', 2) = 'SET',
    'its membership row stays departed: ' || pg_temp.member_row(v_g1, v_u5));
END $$;

-- 5. the refusal does not cost the ledger anything -------------------------------------------------
-- A membership revived before this guard, or any row naming the account, stays readable: the guard
-- refuses writes, it never rewrites data.
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u4 uuid := (SELECT v FROM t_ids WHERE k='u4');
BEGIN
  PERFORM pg_temp.check(
    (SELECT deleted_at IS NOT NULL FROM public.profiles WHERE id = v_u4),
    'the deleted profile is still there, with its tombstone');
  PERFORM pg_temp.check(
    pg_temp.member_row(v_g1, v_u4) <> 'none',
    'the departed membership row is still there for the ledger to resolve');
END $$;

ROLLBACK;
