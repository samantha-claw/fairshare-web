-- [DB] Behavioural tests for the schema-wide search_path pin (#18 + #89).
--
-- Two things are asserted here. First the inventory: no SECURITY DEFINER function in public may be
-- left unpinned or pinned to 'public' alone, because either state lets the session's temporary schema
-- resolve relations ahead of public inside a function that runs as its owner. Second the behaviour:
-- with a temporary table in the session, the functions changed by this migration must still read and
-- write the real public tables.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/search_path_pin.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job.
--
-- It needs the Supabase auth helpers (auth.uid() reading request.jwt.claims), the roles anon,
-- authenticated and service_role, and EXECUTE for authenticated on the two functions it calls, which
-- #13 grants. It is not runnable against Dev until the migrations are applied there.

\set ON_ERROR_STOP on
BEGIN;

-- Fixtures ----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1',  '11111111-1111-1111-1111-111111111111'),  -- owner of g1
  ('u2',  '22222222-2222-2222-2222-222222222222'),  -- a member, so the preview has a reader
  ('g1',  '44444444-4444-4444-4444-444444444444'),
  ('tok', '77777777-7777-7777-7777-777777777777');

DELETE FROM public.group_members WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.groups WHERE id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'u1@example.test', '{"username":"user_one"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'u2@example.test', '{"username":"user_two"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'user_one', 'User One'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'user_two', 'User Two')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Group one', (SELECT v FROM t_ids WHERE k='u1'), 'EGP')
ON CONFLICT (id) DO NOTHING;

-- #34: the invite link is a live row in public.group_invites now, and its plaintext is never readable
-- back out, so this file mints the invite it will present.
INSERT INTO public.group_invites (group_id, token_hash, created_by, expires_at)
VALUES ((SELECT v FROM t_ids WHERE k='g1'),
        sha256(convert_to((SELECT v FROM t_ids WHERE k='tok')::text, 'utf8')),
        (SELECT v FROM t_ids WHERE k='u1'), now() + interval '7 days');

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member')
ON CONFLICT DO NOTHING;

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

-- Calls a function as the given user and returns 'ok' or "SQLSTATE|message".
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

-- Reads the live invite's stored hash as the migration role, so the assertion does not depend on
-- table grants. #34: the plaintext is not readable back out of the table by anyone.
CREATE FUNCTION pg_temp.live_invite(p_group uuid) RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', pg_temp AS $$
  SELECT encode(token_hash, 'hex') FROM public.group_invites
  WHERE group_id = p_group AND revoked_at IS NULL AND expires_at > now()
  ORDER BY created_at DESC LIMIT 1;
$$;

CREATE FUNCTION pg_temp.group_name(p_group uuid) RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', pg_temp AS $$
  SELECT name FROM public.groups WHERE id = p_group;
$$;

GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION pg_temp.call_as(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION pg_temp.live_invite(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION pg_temp.group_name(uuid) TO authenticated;

-- 1. The inventory: nothing may be left in either unsafe state ------------------------------------
DO $$
DECLARE
  v_bad text;
  v_pinned integer;
BEGIN
  SELECT string_agg(p.oid::regprocedure::text || ' (' ||
                    coalesce(array_to_string(p.proconfig, ','), 'no pin') || ')', ', ' ORDER BY 1)
    INTO v_bad
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prokind = 'f' AND p.prosecdef
    AND (p.proconfig IS NULL OR p.proconfig = ARRAY['search_path=public']);

  PERFORM pg_temp.check(v_bad IS NULL,
    'no SECURITY DEFINER function is unpinned or pinned to public alone' ||
    coalesce(': ' || v_bad, ''));

  SELECT string_agg(p.oid::regprocedure::text || ' -> ' ||
                    coalesce(array_to_string(p.proconfig, ','), 'NULL'), ', ' ORDER BY 1)
    INTO v_bad
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prokind = 'f' AND p.prosecdef
    AND NOT (
      p.proconfig = ARRAY['search_path=public, pg_temp']
      OR p.proconfig = ARRAY['search_path=""']
      OR p.proconfig = ARRAY['search_path=pg_catalog']
    );

  PERFORM pg_temp.check(v_bad IS NULL,
    'every SECURITY DEFINER function pins one of the three safe forms' ||
    coalesce(': ' || v_bad, ''));

  SELECT count(*) INTO v_pinned
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prokind = 'f' AND p.prosecdef
    AND p.proconfig = ARRAY['search_path=public, pg_temp'];

  PERFORM pg_temp.check(v_pinned >= 36,
    'at least the 36 functions this migration is responsible for pin public, pg_temp (found ' || v_pinned || ')');
END $$;

-- 2. A temporary table named groups must not be what these functions read --------------------------
-- Both functions below read `groups` unqualified. One was unpinned and one pinned 'public' alone
-- before this migration, so this is the behaviour the pin exists to guarantee, not a property of the
-- functions themselves.
CREATE TEMPORARY TABLE groups (
  id uuid, name text, currency text, owner_id uuid
);
INSERT INTO groups
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'SHADOW', 'XXX',
        (SELECT v FROM t_ids WHERE k='u1'));

-- #34: the invite lookup reads public.group_invites, so a temporary table of that name must not be
-- what it finds either. This one holds an invite for the same group and the same token, with a name
-- that would answer if the lookup were unqualified.
CREATE TEMPORARY TABLE group_invites (
  id uuid, group_id uuid, token_hash bytea, created_by uuid,
  created_at timestamptz, expires_at timestamptz, revoked_at timestamptz
);
INSERT INTO group_invites
VALUES (gen_random_uuid(), (SELECT v FROM t_ids WHERE k='g1'),
        sha256(convert_to((SELECT v FROM t_ids WHERE k='tok')::text, 'utf8')),
        (SELECT v FROM t_ids WHERE k='u1'), now(), now() + interval '7 days', NULL);

-- Both functions have already run in this session, so their cached plans may still resolve `groups`
-- the way the earlier calls did. Discarding the plans makes the next call plan fresh against the
-- temporary table that now exists, which is the position a caller creating one would be in.
DISCARD PLANS;

DO $$
DECLARE
  v_u2  uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_u1  uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_g1  uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_tok uuid := (SELECT v FROM t_ids WHERE k='tok');
  v_r   text;
  v_name text;
  v_before text;
  v_after  text;
BEGIN
  -- get_group_preview_with_token was pinned to 'public' alone before this migration.
  v_r := pg_temp.call_as(v_u2, format('SELECT * FROM public.get_group_preview_with_token(%L, %L)',
                                      v_g1, v_tok));
  SELECT g.name INTO v_name
  FROM public.get_group_preview_with_token(v_g1, v_tok) g;

  PERFORM pg_temp.check(v_r = 'ok', 'the invite preview still works (' || v_r || ')');
  PERFORM pg_temp.check(v_name = 'Group one',
    'the invite preview reads public.groups, not a temporary table named groups (got ' ||
    coalesce(v_name, 'nothing') || ')');

  -- reset_group_invite_token had no pin at all before this migration. #34: it mints into
  -- public.group_invites and returns json, so the proof it wrote the real table is that the real
  -- table's live invite changed while the shadow table above was untouched.
  v_before := pg_temp.live_invite(v_g1);
  v_r := pg_temp.call_as(v_u1, format('SELECT public.reset_group_invite_token(%L)', v_g1));
  v_after := pg_temp.live_invite(v_g1);

  PERFORM pg_temp.check(v_r = 'ok', 'the owner can still reset the invite token (' || v_r || ')');
  PERFORM pg_temp.check(v_after IS NOT NULL AND v_after <> v_before,
    'the reset wrote a new live invite into public.group_invites, not a temporary table of that name');

  -- And the token minted before the reset is dead: minting revokes what was live.
  v_r := pg_temp.call_as(v_u2, format('SELECT * FROM public.get_group_preview_with_token(%L, %L)',
                                      v_g1, v_tok));
  PERFORM pg_temp.check(v_r LIKE '%Invalid or expired invite token%',
    'the replaced invite no longer previews the group (' || v_r || ')');
END $$;

DROP TABLE group_invites;
DROP TABLE groups;

ROLLBACK;
