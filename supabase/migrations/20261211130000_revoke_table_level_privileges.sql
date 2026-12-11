-- [DB] #54: revoke the table-level privileges that RLS cannot see.
--
-- `anon`, `authenticated` and `service_role` each hold TRUNCATE, TRIGGER, REFERENCES and MAINTAIN
-- on every table in `public` (baseline migration, the GRANT block at the end of the file). None of
-- the four is a data privilege, and RLS has no say over any of them: TRUNCATE is checked by the
-- executor against the table ACL, so no policy is consulted and no row is examined. Holding it, one
-- statement empties a table.
--
-- This migration only removes privileges. It grants nothing: which of SELECT / INSERT / UPDATE /
-- DELETE come back, and to which role, is #14's decision and has to wait on #17.

REVOKE TRUNCATE, TRIGGER, REFERENCES, MAINTAIN ON ALL TABLES IN SCHEMA public
  FROM anon, authenticated, service_role;

-- PUBLIC holds no table privileges today, but it is the default target of a careless future GRANT,
-- so close it as well.
REVOKE TRUNCATE, TRIGGER, REFERENCES, MAINTAIN ON ALL TABLES IN SCHEMA public FROM PUBLIC;

-- Tables created by later migrations must not inherit the same four privileges.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE TRUNCATE, TRIGGER, REFERENCES, MAINTAIN ON TABLES FROM anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE TRUNCATE, TRIGGER, REFERENCES, MAINTAIN ON TABLES FROM PUBLIC;

-- Guard: this runs on every apply, so the CI Migrations job (`supabase db reset` on a throwaway
-- stack) and the Dev apply both fail if any of the four is still reachable on any table in
-- `public`, instead of the privilege quietly surviving the REVOKE.
DO $$
DECLARE
  v_table record;
  v_role  text;
  v_priv  text;
  v_roles text[] := ARRAY['anon', 'authenticated', 'service_role'];
  v_privs text[] := ARRAY['TRUNCATE', 'TRIGGER', 'REFERENCES', 'MAINTAIN'];
BEGIN
  IF current_setting('server_version_num')::int < 170000 THEN
    RAISE EXCEPTION 'MAINTAIN is a privilege only from PostgreSQL 17; this migration was written for 17';
  END IF;

  FOR v_table IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename LOOP
    FOREACH v_role IN ARRAY v_roles LOOP
      CONTINUE WHEN NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_role);
      FOREACH v_priv IN ARRAY v_privs LOOP
        IF has_table_privilege(v_role, format('public.%I', v_table.tablename), v_priv) THEN
          RAISE EXCEPTION 'privilege % is still held by % on public.% after the revoke',
            v_priv, v_role, v_table.tablename;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
END
$$;
