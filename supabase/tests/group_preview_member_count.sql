-- [DB] Behavioural tests for #275: the invite join preview states the real member count.
--
-- The problem this pins shut: the join modal counted `group_members` itself. `members_select` is
-- `user_id = auth.uid() OR is_owner_of(group_id) OR is_member_of(group_id)`, so the stranger the
-- screen exists for read 0 rows and the screen said "No members yet" on a group that had two members.
-- A false statement about a group you are about to join is worse than no statement.
--
-- What this file asserts, in order:
--   1. a non-member holding a live token gets the real count from the preview, along with the name,
--      currency and owner display name it already returned;
--   2. the same caller still reads zero rows from `group_members` directly - which is the whole point:
--      the number now comes from the token, not from the caller's RLS visibility;
--   3. the count tracks membership: it is one higher after that stranger joins, and a member who has
--      left is not counted - `group_members` keeps their row with `left_at` set, and the group's own
--      page does not list them as a member either;
--   4. a member and a stranger see the same number, so the count is not a function of who is asking;
--   5. a dead token is refused with the same sentence as before, and the refusal is not a row with a
--      zero count - it is an error;
--   6. the grants survived the drop-and-recreate: `anon` still cannot execute, `authenticated` and
--      `service_role` still can.
--
-- WHAT THIS FILE CANNOT DO: render the modal. It pins the RPC's answer, not the screen that consumes
-- it; the client change belongs to the UI lane and its own check.
--
-- Proven able to bite: with the migration rolled back, section 1 fails on the missing column and
-- section 3 fails on the count, because the six-column function has no member_count to report.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/group_preview_member_count.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job.

\set ON_ERROR_STOP on
BEGIN;

-- Fixtures -----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', 'a1111111-1111-1111-1111-111111111111'),  -- owner of g1, a member
  ('u2', 'a2222222-2222-2222-2222-222222222222'),  -- the second member
  ('u3', 'a3333333-3333-3333-3333-333333333333'),  -- the stranger holding the invite
  ('u4', 'a5555555-5555-5555-5555-555555555555'),  -- joined once and left; the row stays
  ('g1', 'a4444444-4444-4444-4444-444444444444');

DELETE FROM public.group_invites WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.group_members WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.groups WHERE id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3','u4'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3','u4'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'p1@example.test', '{"username":"preview_u1"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'p2@example.test', '{"username":"preview_u2"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'p3@example.test', '{"username":"preview_u3"}'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'p4@example.test', '{"username":"preview_u4"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'preview_u1', 'Preview Owner'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'preview_u2', 'Preview Member'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'preview_u3', 'Preview Stranger'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'preview_u4', 'Preview Departed')
ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name, deleted_at = NULL;

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Preview group', (SELECT v FROM t_ids WHERE k='u1'), 'EGP');

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member');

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

-- Runs a statement as the given user and returns 'ok' or "SQLSTATE|message".
CREATE FUNCTION pg_temp.call_as(p_uid uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_prev  text := current_setting('role');
  v_state text;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  BEGIN
    EXECUTE p_sql;
    v_state := 'ok';
  EXCEPTION WHEN OTHERS THEN
    v_state := SQLSTATE || '|' || SQLERRM;
  END;
  PERFORM set_config('role', v_prev, true);
  RETURN v_state;
END $$;

-- Runs a statement as the given user and returns its json result.
CREATE FUNCTION pg_temp.call_json(p_uid uuid, p_sql text) RETURNS json
LANGUAGE plpgsql AS $$
DECLARE
  v_prev text := current_setting('role');
  v_out  json;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  BEGIN
    EXECUTE p_sql INTO v_out;
  EXCEPTION WHEN OTHERS THEN
    v_out := json_build_object('error', SQLSTATE || '|' || SQLERRM);
  END;
  PERFORM set_config('role', v_prev, true);
  RETURN v_out;
END $$;

-- 1. The stranger holding a live token gets the real count ------------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_tok uuid;
  v_prev json;
  v_members bigint;
BEGIN
  v_tok := ((pg_temp.call_json(v_u1, format('SELECT public.reset_group_invite_token(%L)', v_g1))->>'token'))::uuid;

  v_prev := pg_temp.call_json(v_u3, format(
    'SELECT to_json(t) FROM public.get_group_preview_with_token(%L, %L) t', v_g1, v_tok));

  PERFORM pg_temp.check((v_prev::jsonb) ? 'member_count',
    'the preview returns a member count (got ' || v_prev::text || ')');

  v_members := (v_prev->>'member_count')::bigint;
  PERFORM pg_temp.check(v_members = 2,
    'the stranger sees the real member count, 2, not 0 (got ' || coalesce(v_members::text, 'null') || ')');

  PERFORM pg_temp.check(v_prev->>'name' = 'Preview group', 'and the group name is unchanged');
  PERFORM pg_temp.check(v_prev->>'currency' = 'EGP', 'and the currency is unchanged');
  PERFORM pg_temp.check(v_prev->>'owner_display_name' = 'Preview Owner',
    'and the owner display name is unchanged');
END $$;

-- 2. The same caller still cannot read the rows the count is made of --------------------------------
DO $$
DECLARE
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_visible bigint;
BEGIN
  v_visible := (pg_temp.call_json(v_u3, format(
    'SELECT to_json((SELECT count(*) FROM public.group_members WHERE group_id = %L))', v_g1))#>>'{}')::bigint;

  PERFORM pg_temp.check(v_visible = 0,
    'the stranger still reads 0 group_members rows himself (got ' || coalesce(v_visible::text,'null') || ')');
  PERFORM pg_temp.check(v_visible <> 2,
    'so the 2 the preview returned cannot have come from his own table read');
END $$;

-- 3. The count tracks membership -------------------------------------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_tok uuid;
  v_r text;
  v_after json;
BEGIN
  v_tok := ((pg_temp.call_json(v_u1, format('SELECT public.reset_group_invite_token(%L)', v_g1))->>'token'))::uuid;

  v_r := pg_temp.call_as(v_u3, format('SELECT public.join_group_securely(%L, %L)', v_g1, v_tok));
  PERFORM pg_temp.check(v_r = 'ok', 'the stranger joins with the token (' || v_r || ')');

  v_after := pg_temp.call_json(v_u3, format(
    'SELECT to_json(t) FROM public.get_group_preview_with_token(%L, %L) t', v_g1, v_tok));
  PERFORM pg_temp.check((v_after->>'member_count')::bigint = 3,
    'the count is 3 after the join (got ' || coalesce(v_after->>'member_count','null') || ')');
END $$;

-- 3b. A member who has left is not counted --------------------------------------------------------
DO $$
DECLARE
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_u4 uuid := (SELECT v FROM t_ids WHERE k='u4');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_tok uuid;
  v_before json;
  v_after json;
BEGIN
  v_tok := ((pg_temp.call_json(v_u1, format('SELECT public.reset_group_invite_token(%L)', v_g1))->>'token'))::uuid;
  v_before := pg_temp.call_json(v_u3, format(
    'SELECT to_json(t) FROM public.get_group_preview_with_token(%L, %L) t', v_g1, v_tok));

  -- u4 joined once and left. The row stays so their balance would stay visible; the count must not.
  INSERT INTO public.group_members (group_id, user_id, role, left_at)
  VALUES (v_g1, v_u4, 'member', now());

  v_after := pg_temp.call_json(v_u3, format(
    'SELECT to_json(t) FROM public.get_group_preview_with_token(%L, %L) t', v_g1, v_tok));

  PERFORM pg_temp.check((v_after->>'member_count')::bigint = (v_before->>'member_count')::bigint,
    'a member who has left does not raise the count ('
    || coalesce(v_before->>'member_count','null') || ' before, ' || coalesce(v_after->>'member_count','null') || ' after)');
  PERFORM pg_temp.check(
    (SELECT count(*) FROM public.group_members WHERE group_id = v_g1) = 4,
    'the row is really there, so this is the filter and not a missing row');
END $$;

-- 4. A member and a stranger see the same number ---------------------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_tok uuid;
  v_owner json;
  v_member json;
  v_rows bigint;
BEGIN
  v_tok := ((pg_temp.call_json(v_u1, format('SELECT public.reset_group_invite_token(%L)', v_g1))->>'token'))::uuid;
  SELECT count(*) INTO v_rows FROM public.group_members WHERE group_id = v_g1 AND left_at IS NULL;

  v_owner  := pg_temp.call_json(v_u1, format(
    'SELECT to_json(t) FROM public.get_group_preview_with_token(%L, %L) t', v_g1, v_tok));
  v_member := pg_temp.call_json(v_u2, format(
    'SELECT to_json(t) FROM public.get_group_preview_with_token(%L, %L) t', v_g1, v_tok));

  PERFORM pg_temp.check((v_owner->>'member_count')::bigint = v_rows,
    'the owner sees the number of current members (' || coalesce(v_owner->>'member_count','null') || ' vs ' || v_rows || ')');
  PERFORM pg_temp.check((v_member->>'member_count')::bigint = v_rows,
    'and a plain member sees the same number');
END $$;

-- 5. A dead token is still an error, not a zero count ----------------------------------------------
DO $$
DECLARE
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_r text;
BEGIN
  v_r := pg_temp.call_as(v_u3, format(
    'SELECT count(*) FROM public.get_group_preview_with_token(%L, %L)', v_g1, gen_random_uuid()));

  PERFORM pg_temp.check(v_r LIKE '%Invalid or expired invite token%',
    'an unknown token is refused with the same sentence (' || v_r || ')');
  PERFORM pg_temp.check(v_r <> 'ok',
    'and the refusal is an error, so no caller can mistake it for a group with no members');
END $$;

-- 6. The grants survived the drop-and-recreate -----------------------------------------------------
DO $$
DECLARE
  v_sig text := 'public.get_group_preview_with_token(uuid, uuid)';
BEGIN
  PERFORM pg_temp.check(NOT has_function_privilege('anon', v_sig, 'EXECUTE'),
    'anon still cannot execute the preview');
  PERFORM pg_temp.check(has_function_privilege('authenticated', v_sig, 'EXECUTE'),
    'authenticated can still execute the preview');
  PERFORM pg_temp.check(has_function_privilege('service_role', v_sig, 'EXECUTE'),
    'service_role can still execute the preview');
END $$;

ROLLBACK;
