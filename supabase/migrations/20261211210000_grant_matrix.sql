-- [DB] #14: table grants for `authenticated`, so RLS is the boundary instead of a formality.
--
-- Two environments disagree today, and this migration is what makes them agree:
--
--   * On Dev, `anon` and `authenticated` hold only TRUNCATE, REFERENCES, TRIGGER and MAINTAIN on
--     these tables - no SELECT, INSERT, UPDATE or DELETE. Every direct table query in the app fails
--     at runtime with "permission denied for table", and none of the 34 RLS policies can be
--     evaluated for a client request, because the privilege check happens first.
--   * On a fresh stack (CI, `supabase db reset`), the tables are created by the migration role and
--     inherit Supabase's default privileges, which grant ALL to anon, authenticated and service_role.
--     There RLS is the only thing standing between a browser and the data, and `anon` holds table
--     privileges it should never have had.
--
-- So this is a normalisation, not only a restore: strip the blanket grants from both roles on every
-- public table, then grant `authenticated` exactly what the app does directly, and nothing to `anon`.
-- Route A, per the decision on #14: RLS becomes the real row-level boundary, and everything that
-- moves money stays in the hardened SECURITY DEFINER RPCs from #10/#11/#12/#28, which derive the
-- actor from auth.uid() and do not need a table privilege to do it.
--
-- THE MATRIX, derived from the app's own `.from(...)` calls on main 7f928dbf rather than from what
-- looks tidy. Every row below names the call site that needs it:
--
--   profiles        SELECT, INSERT, UPDATE   dashboard-shell, settings page, use-profile-edit,
--                                            use-auth, auth callback (INSERT, see the note below)
--   friendships     SELECT, UPDATE, DELETE   use-friends, use-create-group, use-profile
--   group_members   SELECT, INSERT           join-group-confirm-modal, use-profile,
--                                            use-create-group (INSERT only: the upsert is sent with
--                                            ignoreDuplicates, so it never takes the UPDATE half)
--   groups          SELECT, INSERT, DELETE   use-create-group (INSERT), use-group-settings (owner
--                                            deleting the group), every group page (SELECT)
--   notifications   SELECT, UPDATE           notification-bell, header, notifications page
--   expenses        SELECT                   all-expenses-modal, use-profile
--   expense_splits  SELECT                   use-profile
--   settlements     SELECT                   use-profile
--
-- Deliberately NOT granted, with the reason:
--   activity_log    the client's two INSERTs moved into the RPCs in #28 and nothing reads the table
--                   from the browser
--   balances        nothing in the app reads it; the balance RPCs compute from the ledger (#12)
--   anon            nothing, on any table. The one path that would need it is the profile INSERT in
--                   the auth callback, which writes before the session exists; that is #42's to fix
--                   by moving the write after authentication, not a reason to hand `anon` a grant.
--
-- Writes that are NOT granted even though an RLS policy for them exists (`expenses` INSERT,
-- `groups` UPDATE, `notifications` DELETE, `settlements` and `activity_log` INSERT, `friendships`
-- INSERT): the app does not use them, and a policy without a grant is inert rather than dangerous.
-- If one of those paths is ever wired up, the grant is a one-line change with a visible diff, which
-- is the point.

-- 1. Strip the blanket grants from both client roles on every public table -------------------------
-- `REVOKE` on a privilege that was never granted is a no-op, so this is safe on Dev, where there is
-- nothing to take away, and necessary on a fresh stack, where there is.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated;

-- 2. The matrix for authenticated -----------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT, UPDATE, DELETE ON public.friendships TO authenticated;
GRANT SELECT, INSERT ON public.group_members TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.groups TO authenticated;
GRANT SELECT, UPDATE ON public.notifications TO authenticated;
GRANT SELECT ON public.expenses TO authenticated;
GRANT SELECT ON public.expense_splits TO authenticated;
GRANT SELECT ON public.settlements TO authenticated;

-- 3. service_role is the server-side key: it is not a browser caller, so it keeps full DML --------
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO service_role;

-- 4. Future objects -------------------------------------------------------------------------------
-- Default privileges are the reason this issue keeps coming back: on a fresh stack every new table
-- is born with ALL for anon, authenticated and service_role, so a table added by a later migration
-- would reopen exactly what this one closes. These defaults make a new table readable by
-- `authenticated` and writable by `service_role`, and invisible to `anon`; a table that needs a
-- client write gets it with an explicit GRANT and a visible diff.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;

-- 5. Guard ----------------------------------------------------------------------------------------
-- Runs on every apply. It asserts the matrix itself, and the two conditions that would silently undo
-- it: a table-level privilege on anon, or a default ACL that would re-grant on the next object.
DO $$
DECLARE
  v_bad      text;
  v_tbl      record;
  v_expected jsonb := '{
    "profiles":       ["SELECT","INSERT","UPDATE"],
    "friendships":    ["SELECT","UPDATE","DELETE"],
    "group_members":  ["SELECT","INSERT"],
    "groups":         ["SELECT","INSERT","DELETE"],
    "notifications":  ["SELECT","UPDATE"],
    "expenses":       ["SELECT"],
    "expense_splits": ["SELECT"],
    "settlements":    ["SELECT"]
  }'::jsonb;
  v_want     text[];
  v_have     text[];
  v_priv     text;
BEGIN
  -- anon holds nothing on any public table.
  FOR v_tbl IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 1
  LOOP
    FOREACH v_priv IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE'] LOOP
      IF has_table_privilege('anon', format('public.%I', v_tbl.relname), v_priv) THEN
        RAISE EXCEPTION 'anon holds % on public.%', v_priv, v_tbl.relname;
      END IF;
    END LOOP;
  END LOOP;

  -- authenticated holds exactly the matrix, per table.
  FOR v_tbl IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 1
  LOOP
    v_have := ARRAY[]::text[];
    FOREACH v_priv IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE'] LOOP
      IF has_table_privilege('authenticated', format('public.%I', v_tbl.relname), v_priv) THEN
        v_have := v_have || v_priv;
      END IF;
    END LOOP;

    v_want := ARRAY(SELECT jsonb_array_elements_text(coalesce(v_expected -> v_tbl.relname, '[]'::jsonb)));

    IF v_have IS DISTINCT FROM v_want THEN
      RAISE EXCEPTION 'public.% : authenticated holds % but the matrix says %',
        v_tbl.relname, coalesce(array_to_string(v_have, ','), 'nothing'),
        coalesce(array_to_string(v_want, ','), 'nothing');
    END IF;
  END LOOP;

  -- service_role keeps full DML.
  FOR v_tbl IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 1
  LOOP
    IF NOT has_table_privilege('service_role', format('public.%I', v_tbl.relname), 'SELECT')
       OR NOT has_table_privilege('service_role', format('public.%I', v_tbl.relname), 'INSERT')
       OR NOT has_table_privilege('service_role', format('public.%I', v_tbl.relname), 'UPDATE')
       OR NOT has_table_privilege('service_role', format('public.%I', v_tbl.relname), 'DELETE') THEN
      RAISE EXCEPTION 'service_role lost DML on public.%', v_tbl.relname;
    END IF;
  END LOOP;

  -- No default ACL that applies to `public` may hand anon anything, or hand authenticated a write
  -- on future tables. Scoped deliberately:
  --   * only the defaults of roles that own a public object, because a default attached to a role
  --     that owns nothing here cannot affect these tables, and `supabase_admin`'s entries cannot be
  --     changed from this role at all (postgres is neither its member nor a superuser on Dev). The
  --     ownership assertion in supabase/tests/grant_matrix.sql is what stops that becoming a hole;
  --   * only entries for schema public and global entries, because other schemas (auth, storage,
  --     extensions) carry defaults of their own that are not ours to change and do not apply here.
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

  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'a default ACL that applies to public would re-grant privileges this migration removes: %', v_bad;
  END IF;
END
$$;
