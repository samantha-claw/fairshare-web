-- [DB] Behavioural tests for #34: invite tokens are hashed, expiring rows in public.group_invites,
-- and nothing but the mint RPC ever hands a plaintext token to a client.
--
-- The problem this pins shut: `groups.invite_token` was a plain uuid that never expired, readable by
-- every member straight from the table (`authenticated` held table-level SELECT on public.groups and
-- the groups_select policy covers current and former members), and handed to every member by
-- get_group_details. A token in a query string lands in access logs, browser history and Referer
-- headers.
--
-- What this file asserts, in order:
--   1. the storage: the column is gone, the table exists, RLS is on with no policies, and no client
--      role holds any privilege on it;
--   2. the token is stored as a hash and the plaintext appears nowhere in the table;
--   3. minting is owner-only, and the mint returns the token with a 7-day expiry;
--   4. minting again kills the previous link;
--   5. expiry and revocation both kill a link, and all three failures (unknown, expired, revoked) give
--      the same sentence, so the door cannot be used to tell a stale link from a wrong one;
--   6. get_group_details carries no token for anyone, and its invite metadata is owner-only;
--   7. the two doors that accept a token - the preview and the join - refuse a dead one.
--
-- Proven able to bite: against the schema before 20261212340000 the first two assertions fail, because
-- `groups.invite_token` still exists and a member can read it straight out of the table. Three further
-- mutations were tried and each fails this file with its own sentence: granting `authenticated` SELECT
-- on `group_invites`, re-adding `groups.invite_token`, and dropping the expiry check from
-- `join_group_securely`.
--
-- WHAT THIS FILE CANNOT DO: run two callers at once. It is one psql session, so it cannot reproduce the
-- mint-against-mint or revoke-against-mint race that `FOR UPDATE` exists to close. Rather than write a
-- test that looks like it proves serialisation, this file pins the two things it can: the observable
-- invariant after any sequence of mint and revoke calls (section 6), and the lock itself in both
-- function bodies (section 7). The race itself was demonstrated out of band, in two sessions on a real
-- Postgres, with and without the lock.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/invite_tokens.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job.

\set ON_ERROR_STOP on
BEGIN;

-- Fixtures -----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', '11111111-1111-1111-1111-111111111111'),  -- owner of both groups
  ('u2', '22222222-2222-2222-2222-222222222222'),  -- member of g1, not the owner
  ('u3', '33333333-3333-3333-3333-333333333333'),  -- not a member of either group
  ('g1', '44444444-4444-4444-4444-444444444444'),
  ('g2', '55555555-5555-5555-5555-555555555555');

DELETE FROM public.group_invites WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2'));
DELETE FROM public.group_members WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2'));
DELETE FROM public.groups WHERE id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2'));
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'i1@example.test', '{"username":"invite_u1"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'i2@example.test', '{"username":"invite_u2"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'i3@example.test', '{"username":"invite_u3"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'invite_u1', 'Invite U1'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'invite_u2', 'Invite U2'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'invite_u3', 'Invite U3')
ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name, deleted_at = NULL;

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Invite group one', (SELECT v FROM t_ids WHERE k='u1'), 'EGP'),
       ((SELECT v FROM t_ids WHERE k='g2'), 'Invite group two', (SELECT v FROM t_ids WHERE k='u1'), 'EGP');

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u1'), 'owner');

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
    PERFORM set_config('role', v_prev, true);
    RAISE;
  END;
  PERFORM set_config('role', v_prev, true);
  RETURN v_out;
END $$;

-- 1. the storage -----------------------------------------------------------------------------------
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
BEGIN
  PERFORM pg_temp.check(to_regclass('public.group_invites') IS NOT NULL,
    'public.group_invites exists');

  PERFORM pg_temp.check(NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'groups' AND column_name = 'invite_token'),
    'public.groups no longer carries invite_token');

  PERFORM pg_temp.check(
    (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.group_invites'::regclass),
    'group_invites has row level security enabled');

  PERFORM pg_temp.check(
    (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename='group_invites') = 0,
    'group_invites has no policies at all: it is reachable only through the RPCs');

  PERFORM pg_temp.check(
    NOT has_table_privilege('authenticated', 'public.group_invites', 'SELECT')
    AND NOT has_table_privilege('authenticated', 'public.group_invites', 'INSERT')
    AND NOT has_table_privilege('authenticated', 'public.group_invites', 'UPDATE')
    AND NOT has_table_privilege('authenticated', 'public.group_invites', 'DELETE'),
    'authenticated holds no privilege on group_invites');

  PERFORM pg_temp.check(
    NOT has_table_privilege('anon', 'public.group_invites', 'SELECT'),
    'anon holds no privilege on group_invites');

  -- The sentence that fails first on the old schema: a member could read the token straight out of
  -- public.groups, which is the whole reason this migration exists.
  PERFORM pg_temp.check(
    pg_temp.call_as((SELECT v FROM t_ids WHERE k='u2'),
      format('SELECT invite_token::text FROM public.groups WHERE id = %L', v_g1))
      NOT LIKE 'ok%',
    'a member cannot read an invite token straight out of public.groups');
END $$;

-- 2. minting, and what is stored -------------------------------------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_mint json;
  v_tok  uuid;
  v_r    text;
  v_days numeric;
BEGIN
  -- Only the owner mints.
  v_r := pg_temp.call_as(v_u2, format('SELECT public.reset_group_invite_token(%L)', v_g1));
  PERFORM pg_temp.check(v_r LIKE '%Only the group owner can reset the invite token%',
    'a member who is not the owner cannot mint an invite (' || v_r || ')');

  v_r := pg_temp.call_as(v_u3, format('SELECT public.reset_group_invite_token(%L)', v_g1));
  PERFORM pg_temp.check(v_r LIKE '%Only the group owner can reset the invite token%',
    'a non-member cannot mint an invite (' || v_r || ')');

  -- The owner mints, and gets the token and its expiry back.
  v_mint := pg_temp.call_json(v_u1, format('SELECT public.reset_group_invite_token(%L)', v_g1));
  v_tok  := (v_mint->>'token')::uuid;

  PERFORM pg_temp.check((v_mint::jsonb) ? 'token' AND (v_mint::jsonb) ? 'expires_at',
    'the mint returns a token and an expiry');
  PERFORM pg_temp.check(v_tok IS NOT NULL, 'the minted token is a uuid');

  SELECT extract(epoch FROM ((v_mint->>'expires_at')::timestamptz - now())) / 86400 INTO v_days;
  PERFORM pg_temp.check(v_days BETWEEN 6.9 AND 7.01,
    'the minted invite expires in 7 days (got ' || round(v_days, 2) || ')');

  -- Stored as a hash, and the plaintext is nowhere in the table.
  PERFORM pg_temp.check(EXISTS (
      SELECT 1 FROM public.group_invites
      WHERE group_id = v_g1
        AND token_hash = sha256(convert_to(v_tok::text, 'utf8'))
        AND revoked_at IS NULL
        AND expires_at > now()),
    'the live invite is stored as the sha256 of the token');

  PERFORM pg_temp.check(NOT EXISTS (
      SELECT 1 FROM public.group_invites
      WHERE group_id = v_g1
        AND token_hash = convert_to(v_tok::text, 'utf8')),
    'the raw token is not stored');

  PERFORM pg_temp.check(NOT EXISTS (
      SELECT 1 FROM public.group_invites
      WHERE group_id = v_g1
        AND encode(token_hash, 'escape') LIKE '%' || v_tok::text || '%'),
    'the plaintext token appears nowhere in the stored bytes');
END $$;

-- 3. a live invite opens both doors ---------------------------------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_mint json;
  v_tok  uuid;
  v_r    text;
BEGIN
  v_mint := pg_temp.call_json(v_u1, format('SELECT public.reset_group_invite_token(%L)', v_g1));
  v_tok  := (v_mint->>'token')::uuid;

  v_r := pg_temp.call_as(v_u3, format('SELECT * FROM public.get_group_preview_with_token(%L, %L)',
                                      v_g1, v_tok));
  PERFORM pg_temp.check(v_r = 'ok', 'a live token previews the group (' || v_r || ')');

  v_r := pg_temp.call_as(v_u3, format('SELECT public.join_group_securely(%L, %L)', v_g1, v_tok));
  PERFORM pg_temp.check(v_r = 'ok', 'a live token joins the group (' || v_r || ')');
  PERFORM pg_temp.check(EXISTS (
      SELECT 1 FROM public.group_members
      WHERE group_id = v_g1 AND user_id = v_u3 AND left_at IS NULL),
    'and the joiner is an active member');

  -- Minting again kills the link handed out a moment ago.
  v_mint := pg_temp.call_json(v_u1, format('SELECT public.reset_group_invite_token(%L)', v_g1));
  PERFORM pg_temp.check((v_mint->>'token')::uuid <> v_tok,
    'a second mint returns a different token');

  v_r := pg_temp.call_as(v_u3, format('SELECT * FROM public.get_group_preview_with_token(%L, %L)',
                                      v_g1, v_tok));
  PERFORM pg_temp.check(v_r LIKE '%Invalid or expired invite token%',
    'the replaced token no longer previews the group (' || v_r || ')');

  PERFORM pg_temp.check(
    (SELECT count(*) FROM public.group_invites
      WHERE group_id = v_g1 AND revoked_at IS NULL AND expires_at > now()) = 1,
    'one live invite per group, not two');
END $$;

-- 4. expiry, revocation, and one sentence for all three failures ----------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_g2 uuid := (SELECT v FROM t_ids WHERE k='g2');
  v_expired uuid := 'aaaaaaaa-0000-4000-8000-00000000000e';
  v_revoked uuid := 'aaaaaaaa-0000-4000-8000-00000000000f';
  v_unknown uuid := 'aaaaaaaa-0000-4000-8000-00000000000d';
  v_r_exp text; v_r_rev text; v_r_unk text;
  v_j_exp text; v_j_rev text; v_j_unk text;
  v_mint json;
  v_tok uuid;
  v_r text;
BEGIN
  -- One expired and one revoked invite for g2, written as the migration role because only the RPCs
  -- can write live rows and neither state is reachable through them.
  INSERT INTO public.group_invites (group_id, token_hash, created_by, expires_at)
  VALUES (v_g2, sha256(convert_to(v_expired::text, 'utf8')), v_u1, now() - interval '1 hour'),
         (v_g2, sha256(convert_to(v_revoked::text, 'utf8')), v_u1, now() + interval '7 days');
  UPDATE public.group_invites SET revoked_at = now()
   WHERE group_id = v_g2 AND token_hash = sha256(convert_to(v_revoked::text, 'utf8'));

  v_r_exp := pg_temp.call_as(v_u3, format('SELECT * FROM public.get_group_preview_with_token(%L, %L)', v_g2, v_expired));
  v_r_rev := pg_temp.call_as(v_u3, format('SELECT * FROM public.get_group_preview_with_token(%L, %L)', v_g2, v_revoked));
  v_r_unk := pg_temp.call_as(v_u3, format('SELECT * FROM public.get_group_preview_with_token(%L, %L)', v_g2, v_unknown));

  PERFORM pg_temp.check(v_r_exp LIKE '%Invalid or expired invite token%',
    'an expired token does not preview the group (' || v_r_exp || ')');
  PERFORM pg_temp.check(v_r_rev LIKE '%Invalid or expired invite token%',
    'a revoked token does not preview the group (' || v_r_rev || ')');
  PERFORM pg_temp.check(v_r_exp = v_r_rev AND v_r_rev = v_r_unk,
    'expired, revoked and unknown are indistinguishable at the preview');

  v_j_exp := pg_temp.call_as(v_u3, format('SELECT public.join_group_securely(%L, %L)', v_g2, v_expired));
  v_j_rev := pg_temp.call_as(v_u3, format('SELECT public.join_group_securely(%L, %L)', v_g2, v_revoked));
  v_j_unk := pg_temp.call_as(v_u3, format('SELECT public.join_group_securely(%L, %L)', v_g2, v_unknown));

  PERFORM pg_temp.check(v_j_exp = 'P0001|Invalid or expired invite link.',
    'an expired token does not join (' || v_j_exp || ')');
  PERFORM pg_temp.check(v_j_exp = v_j_rev AND v_j_rev = v_j_unk,
    'expired, revoked and unknown are indistinguishable at the join');

  PERFORM pg_temp.check(NOT EXISTS (
      SELECT 1 FROM public.group_members WHERE group_id = v_g2 AND user_id = v_u3),
    'and none of the three created a membership');

  -- Revocation by the owner kills a live link, and says how many it killed.
  v_mint := pg_temp.call_json(v_u1, format('SELECT public.reset_group_invite_token(%L)', v_g2));
  v_tok := (v_mint->>'token')::uuid;

  v_r := pg_temp.call_as(v_u2, format('SELECT public.revoke_group_invite(%L)', v_g2));
  PERFORM pg_temp.check(v_r LIKE '%Only the group owner can revoke the invite link%',
    'a member who is not the owner cannot revoke the link (' || v_r || ')');

  v_mint := pg_temp.call_json(v_u1, format('SELECT public.revoke_group_invite(%L)', v_g2));
  PERFORM pg_temp.check((v_mint->>'revoked')::int = 1, 'the owner revokes the live invite');

  v_r := pg_temp.call_as(v_u3, format('SELECT public.join_group_securely(%L, %L)', v_g2, v_tok));
  PERFORM pg_temp.check(v_r = 'P0001|Invalid or expired invite link.',
    'the revoked link no longer joins (' || v_r || ')');

  v_mint := pg_temp.call_json(v_u1, format('SELECT public.revoke_group_invite(%L)', v_g2));
  PERFORM pg_temp.check((v_mint->>'revoked')::int = 0,
    'revoking again revokes nothing, and says so');
END $$;

-- 5. get_group_details carries no token, and its invite metadata is owner-only ---------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_g2 uuid := (SELECT v FROM t_ids WHERE k='g2');
  v_det json;
  v_mint json;
BEGIN
  v_mint := pg_temp.call_json(v_u1, format('SELECT public.reset_group_invite_token(%L)', v_g1));
  PERFORM pg_temp.check((v_mint::jsonb) ? 'token', 'the owner can mint for g1');

  -- The owner: invite metadata, and no token anywhere in the payload.
  v_det := pg_temp.call_json(v_u1, format('SELECT public.get_group_details(%L)', v_g1));
  PERFORM pg_temp.check(NOT ((v_det->'group')::jsonb ? 'invite_token'),
    'get_group_details no longer returns group.invite_token');
  PERFORM pg_temp.check((v_det->'invite'->>'active')::boolean IS TRUE,
    'the owner sees that a live invite exists');
  PERFORM pg_temp.check((v_det->'invite'->>'expires_at') IS NOT NULL,
    'the owner sees when it expires');
  PERFORM pg_temp.check(position('"token"' in v_det::text) = 0,
    'the payload contains no token field at all');

  -- A member who is not the owner: no invite metadata.
  v_det := pg_temp.call_json(v_u2, format('SELECT public.get_group_details(%L)', v_g1));
  PERFORM pg_temp.check(v_det->>'invite' IS NULL,
    'a member who is not the owner gets no invite metadata');
  PERFORM pg_temp.check(NOT ((v_det->'group')::jsonb ? 'invite_token'),
    'and no token either');

  -- The owner of a group with no live invite sees an inactive invite rather than nothing.
  v_det := pg_temp.call_json(v_u1, format('SELECT public.get_group_details(%L)', v_g2));
  PERFORM pg_temp.check((v_det->'invite'->>'active')::boolean IS FALSE,
    'a group with no live invite reports active false to its owner');
  PERFORM pg_temp.check(v_det->'invite'->>'expires_at' IS NULL,
    'and no expiry');
END $$;

-- 6. the invariant after any sequence of mint and revoke calls -------------------------------------
-- One caller at a time, which is all a single session can do. Section 7 pins the lock that carries
-- this same invariant across two callers.
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_mint json;
  v_live integer;
  v_tok  uuid;
  v_prev uuid;
  v_r    text;
BEGIN
  -- start from nothing live
  PERFORM pg_temp.call_json(v_u1, format('SELECT public.revoke_group_invite(%L)', v_g1));
  SELECT count(*) INTO v_live FROM public.group_invites
   WHERE group_id = v_g1 AND revoked_at IS NULL AND expires_at > now();
  PERFORM pg_temp.check(v_live = 0, 'no live invite to start the sequence');

  -- mint, then mint again
  v_mint := pg_temp.call_json(v_u1, format('SELECT public.reset_group_invite_token(%L)', v_g1));
  v_prev := (v_mint->>'token')::uuid;
  v_mint := pg_temp.call_json(v_u1, format('SELECT public.reset_group_invite_token(%L)', v_g1));
  v_tok  := (v_mint->>'token')::uuid;

  SELECT count(*) INTO v_live FROM public.group_invites
   WHERE group_id = v_g1 AND revoked_at IS NULL AND expires_at > now();
  PERFORM pg_temp.check(v_live = 1, 'after two mints, exactly one live invite (got ' || v_live || ')');

  -- the newer token works, the older one does not
  v_r := pg_temp.call_as(v_u2, format('SELECT * FROM public.get_group_preview_with_token(%L, %L)', v_g1, v_tok));
  PERFORM pg_temp.check(v_r = 'ok', 'the newest token previews the group (' || v_r || ')');
  v_r := pg_temp.call_as(v_u2, format('SELECT * FROM public.get_group_preview_with_token(%L, %L)', v_g1, v_prev));
  PERFORM pg_temp.check(v_r LIKE '%Invalid or expired invite token%',
    'the token it replaced does not (' || v_r || ')');

  -- revoke, then mint, then revoke twice
  PERFORM pg_temp.call_json(v_u1, format('SELECT public.revoke_group_invite(%L)', v_g1));
  SELECT count(*) INTO v_live FROM public.group_invites
   WHERE group_id = v_g1 AND revoked_at IS NULL AND expires_at > now();
  PERFORM pg_temp.check(v_live = 0, 'after a revoke, no live invite (got ' || v_live || ')');
  v_r := pg_temp.call_as(v_u2, format('SELECT public.join_group_securely(%L, %L)', v_g1, v_tok));
  PERFORM pg_temp.check(v_r = 'P0001|Invalid or expired invite link.',
    'and the revoked token cannot be joined (' || v_r || ')');

  v_mint := pg_temp.call_json(v_u1, format('SELECT public.reset_group_invite_token(%L)', v_g1));
  v_tok  := (v_mint->>'token')::uuid;
  PERFORM pg_temp.call_json(v_u1, format('SELECT public.revoke_group_invite(%L)', v_g1));
  v_mint := pg_temp.call_json(v_u1, format('SELECT public.revoke_group_invite(%L)', v_g1));

  SELECT count(*) INTO v_live FROM public.group_invites
   WHERE group_id = v_g1 AND revoked_at IS NULL AND expires_at > now();
  PERFORM pg_temp.check(v_live = 0, 'after mint-then-revoke-twice, still no live invite');
  PERFORM pg_temp.check((v_mint->>'revoked')::int = 0,
    'and the second revoke reports that it revoked nothing');
END $$;

-- 7. the lock that carries that invariant across two callers --------------------------------------
-- This pins the mechanism, not the behaviour: a single session cannot make two callers overlap. The
-- bodies are read from the catalogue, so a later rewrite that drops the lock fails here.
DO $$
DECLARE
  v_reset  text;
  v_revoke text;
BEGIN
  SELECT pg_get_functiondef('public.reset_group_invite_token(uuid)'::regprocedure) INTO v_reset;
  SELECT pg_get_functiondef('public.revoke_group_invite(uuid)'::regprocedure) INTO v_revoke;

  PERFORM pg_temp.check(v_reset ~* 'from public\.groups\s+where\s+id\s*=\s*p_group_id\s+for\s+update',
    'reset_group_invite_token locks the group row before it revokes and inserts');
  PERFORM pg_temp.check(v_revoke ~* 'from public\.groups\s+where\s+id\s*=\s*p_group_id\s+for\s+update',
    'revoke_group_invite locks the group row too');

  -- Both refusals are 42501 like every other refusal in this migration, so the app half can match on
  -- the code rather than the sentence.
  PERFORM pg_temp.check(
    pg_temp.call_as((SELECT v FROM t_ids WHERE k='u2'),
      format('SELECT public.reset_group_invite_token(%L)', (SELECT v FROM t_ids WHERE k='g1')))
      LIKE '42501|%',
    'a non-owner mint is refused with 42501');
  PERFORM pg_temp.check(
    pg_temp.call_as((SELECT v FROM t_ids WHERE k='u2'),
      format('SELECT public.revoke_group_invite(%L)', (SELECT v FROM t_ids WHERE k='g1')))
      LIKE '42501|%',
    'a non-owner revoke is refused with 42501');
END $$;

ROLLBACK;
