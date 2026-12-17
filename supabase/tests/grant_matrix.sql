-- [DB] The grant matrix for #14, asserted after every migration has applied.
--
-- This is the assertion #54's review asked for: the guards inside individual migrations run at their
-- own position in the chain, so a later migration that re-granted a privilege would still pass them.
-- This file runs in the Migrations job after `supabase db reset --no-seed`, which means after every
-- migration, so it sees the final state.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/grant_matrix.sql
--
-- It needs the roles anon, authenticated and service_role, and the Supabase auth helpers for the
-- behavioural checks at the end.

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

-- #13 removed PUBLIC's default EXECUTE on functions created by the migration role, so the helper
-- needs its own grant for the roles the behavioural block switches into.
GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated, anon;

-- 1. The matrix, per role per table ---------------------------------------------------------------
-- One entry changed deliberately: `group_members` lost INSERT in #41 - membership rows are created by
-- `add_member_to_group` and `join_group_securely` only, and the behavioural block below asserts that a
-- direct insert is refused. Before that it was `activity_log` was `[]` until #265. The table gained a SELECT policy
-- in `20261212190000` and no grant to fire it, so nothing could read it; `20261212330000` grants SELECT
-- and that policy narrows the rows to `was_member_of`. Writes stay ungranted, and the behavioural block
-- further down still asserts that.
--
-- One entry changed in #250: `groups` lost INSERT, because a group row is created by
-- `create_group` only. SELECT and DELETE stay - the client reads groups and still deletes an
-- empty one - and the behavioural block below asserts that a direct insert is refused.
DO $$
DECLARE
  v_expected jsonb := '{
    "profiles":       ["SELECT","INSERT","UPDATE"],
    "friendships":    ["SELECT","UPDATE","DELETE"],
    "group_members":  ["SELECT"],
    "groups":         ["SELECT","DELETE"],
    "notifications":  ["SELECT","UPDATE"],
    "expenses":       ["SELECT"],
    "expense_splits": ["SELECT"],
    "settlements":    ["SELECT"],
    "balances":       [],
    "activity_log":   ["SELECT"],
    "push_subscriptions": ["SELECT","INSERT","UPDATE","DELETE"]
  }'::jsonb;
  v_tbl  record;
  v_priv text;
  v_want text[];
  v_have text[];
BEGIN
  FOR v_tbl IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 1
  LOOP
    -- authenticated: exactly the matrix.
    v_have := ARRAY[]::text[];
    FOREACH v_priv IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE'] LOOP
      IF has_table_privilege('authenticated', format('public.%I', v_tbl.relname), v_priv) THEN
        v_have := v_have || v_priv;
      END IF;
    END LOOP;
    v_want := ARRAY(SELECT jsonb_array_elements_text(coalesce(v_expected -> v_tbl.relname, '[]'::jsonb)));

    PERFORM pg_temp.check(v_have IS NOT DISTINCT FROM v_want,
      format('authenticated on %s holds [%s], matrix says [%s]',
             v_tbl.relname, coalesce(array_to_string(v_have, ','), ''),
             coalesce(array_to_string(v_want, ','), '')));

    -- anon: nothing at all.
    FOREACH v_priv IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE'] LOOP
      PERFORM pg_temp.check(
        NOT has_table_privilege('anon', format('public.%I', v_tbl.relname), v_priv),
        format('anon holds no %s on %s', v_priv, v_tbl.relname));
    END LOOP;

    -- service_role: full DML.
    PERFORM pg_temp.check(
      has_table_privilege('service_role', format('public.%I', v_tbl.relname), 'SELECT')
      AND has_table_privilege('service_role', format('public.%I', v_tbl.relname), 'INSERT')
      AND has_table_privilege('service_role', format('public.%I', v_tbl.relname), 'UPDATE')
      AND has_table_privilege('service_role', format('public.%I', v_tbl.relname), 'DELETE'),
      format('service_role holds full DML on %s', v_tbl.relname));
  END LOOP;
END $$;

-- 2. The four privileges #54 removed must still be gone from both client roles ---------------------
DO $$
DECLARE
  v_tbl  record;
  v_priv text;
BEGIN
  FOR v_tbl IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 1
  LOOP
    FOREACH v_priv IN ARRAY ARRAY['TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'] LOOP
      PERFORM pg_temp.check(
        NOT has_table_privilege('anon', format('public.%I', v_tbl.relname), v_priv)
        AND NOT has_table_privilege('authenticated', format('public.%I', v_tbl.relname), v_priv),
        format('neither client role holds %s on %s', v_priv, v_tbl.relname));
    END LOOP;
  END LOOP;
END $$;

-- 3. The default ACLs cannot re-grant on the next object ------------------------------------------
-- This is the half that a per-migration guard cannot see: a default attached to the role that creates
-- objects, which is how a table added by a future migration would reopen #14 on a fresh stack.
DO $$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(format('%s on %s (%s): %s',
                    r.rolname,
                    coalesce(n.nspname, 'all schemas'),
                    d.defaclobjtype,
                    d.defaclacl), '; ')
    INTO v_bad
  FROM pg_default_acl d
  JOIN pg_roles r ON r.oid = d.defaclrole
  LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace
  WHERE d.defaclobjtype IN ('r', 'f')
    AND (d.defaclnamespace = 0 OR n.nspname = 'public')
    AND r.rolname IN (
      SELECT DISTINCT pg_get_userbyid(c.relowner)
      FROM pg_class c JOIN pg_namespace pn ON pn.oid = c.relnamespace
      WHERE pn.nspname = 'public' AND c.relkind = 'r'
    )
    AND EXISTS (
      SELECT 1 FROM aclexplode(d.defaclacl) a
      JOIN pg_roles g ON g.oid = a.grantee
      WHERE g.rolname = 'anon'
         OR (g.rolname = 'authenticated' AND a.privilege_type IN ('INSERT','UPDATE','DELETE','TRUNCATE'))
         OR (a.grantee = 0 AND d.defaclobjtype = 'f' AND a.privilege_type = 'EXECUTE')
    );

  PERFORM pg_temp.check(v_bad IS NULL,
    'no default ACL that applies to public re-grants to anon, a write to authenticated, or EXECUTE to PUBLIC' ||
    coalesce(': ' || v_bad, ''));
END $$;

-- 4. RLS and ownership: the two things a grant cannot make safe on its own -------------------------
-- RLS first, because the default privileges this migration adds are only safe with it. A table created
-- by a later migration is born readable by every signed-in user; that is the row-level boundary only if
-- RLS is on, and without it the grant alone is the whole boundary. Nothing else in this file would
-- notice: every privilege assertion above passes on a table with RLS off.
--
-- Then ownership: a REVOKE on an object the executing role does not own is a warning, not an error, so
-- an object owned by some other role could keep a privilege through every revoke in the chain. All 45
-- functions and 10 tables are owned by the migration role today; this keeps it that way.
DO $$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(format('%s.%s', n.nspname, c.relname), '; ')
    INTO v_bad
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity;

  PERFORM pg_temp.check(v_bad IS NULL,
    'every public table has row level security enabled' || coalesce(': ' || v_bad, ''));

  SELECT string_agg(format('%s.%s owned by %s', n.nspname, c.relname, pg_get_userbyid(c.relowner)), '; ')
    INTO v_bad
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r'
    AND pg_get_userbyid(c.relowner) <> current_user;

  PERFORM pg_temp.check(v_bad IS NULL,
    'every public table is owned by the migration role' || coalesce(': ' || v_bad, ''));

  SELECT string_agg(format('public.%s owned by %s', p.oid::regprocedure, pg_get_userbyid(p.proowner)), '; ')
    INTO v_bad
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND pg_get_userbyid(p.proowner) <> current_user;

  PERFORM pg_temp.check(v_bad IS NULL,
    'every public function is owned by the migration role' || coalesce(': ' || v_bad, ''));
END $$;

-- 5. Behaviour: the matrix is what the app actually experiences ------------------------------------
-- The grants above are only correct if a real role can do the reads the app does and is refused the
-- writes it does not.
DO $$
DECLARE
  v_u1 uuid := '11111111-1111-1111-1111-111111111111';
  v_g1 uuid := '44444444-4444-4444-4444-444444444444';
  v_prev text := current_setting('role');
  v_n integer;
BEGIN
  -- Fixtures, as the migration role.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_u1, 'matrix@example.test', '{"username":"matrix_user"}') ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.profiles (id, username, display_name)
  VALUES (v_u1, 'matrix_user', 'Matrix User') ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.groups (id, name, owner_id, currency)
  VALUES (v_g1, 'Matrix group', v_u1, 'EGP') ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.group_members (group_id, user_id, role)
  VALUES (v_g1, v_u1, 'owner') ON CONFLICT DO NOTHING;

  -- authenticated can read what the app reads.
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_u1, 'role', 'authenticated')::text, true);

  SELECT count(*) INTO v_n FROM public.profiles WHERE id = v_u1;
  PERFORM pg_temp.check(v_n = 1, 'authenticated can SELECT their own profile');

  SELECT count(*) INTO v_n FROM public.groups WHERE id = v_g1;
  PERFORM pg_temp.check(v_n = 1, 'authenticated can SELECT a group they belong to');

  SELECT count(*) INTO v_n FROM public.expenses WHERE group_id = v_g1;
  PERFORM pg_temp.check(v_n = 0, 'authenticated can SELECT expenses (none here)');

  -- and is refused the writes the app does not make.
  BEGIN
    INSERT INTO public.settlements (group_id, from_user, to_user, amount, status, created_by)
    VALUES (v_g1, v_u1, v_u1, 1, 'pending', v_u1);
    PERFORM pg_temp.check(false, 'authenticated must not be able to INSERT a settlement directly');
  EXCEPTION WHEN insufficient_privilege THEN
    PERFORM pg_temp.check(true, 'authenticated cannot INSERT a settlement directly');
  END;

  BEGIN
    INSERT INTO public.activity_log (group_id, user_id, action, metadata)
    VALUES (v_g1, v_u1, 'settlement_initiated', '{}'::jsonb);
    PERFORM pg_temp.check(false, 'authenticated must not be able to INSERT into activity_log');
  EXCEPTION WHEN insufficient_privilege THEN
    PERFORM pg_temp.check(true, 'authenticated cannot INSERT into activity_log');
  END;

  BEGIN
    DELETE FROM public.expense_splits WHERE user_id = v_u1;
    PERFORM pg_temp.check(false, 'authenticated must not be able to DELETE expense_splits');
  EXCEPTION WHEN insufficient_privilege THEN
    PERFORM pg_temp.check(true, 'authenticated cannot DELETE expense_splits');
  END;

  PERFORM set_config('role', v_prev, true);

  -- anon can read nothing at all.
  PERFORM set_config('role', 'anon', true);
  PERFORM set_config('request.jwt.claims', '{}', true);
  BEGIN
    SELECT count(*) INTO v_n FROM public.profiles;
    PERFORM pg_temp.check(false, 'anon must not be able to SELECT profiles');
  EXCEPTION WHEN insufficient_privilege THEN
    PERFORM pg_temp.check(true, 'anon cannot SELECT profiles');
  END;
  PERFORM set_config('role', v_prev, true);
END $$;

ROLLBACK;
