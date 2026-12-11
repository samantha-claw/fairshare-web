-- [DB] rollback for 20261211130000_revoke_table_level_privileges.sql
--
-- A rollback puts the database back where it was, not where it should be, so this restores the
-- privileges that existed before the fix. While it is applied, #54 is open again: any holder of the
-- anon key can TRUNCATE a table without RLS being consulted.

GRANT TRUNCATE, TRIGGER, REFERENCES, MAINTAIN ON ALL TABLES IN SCHEMA public
  TO anon, authenticated, service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT TRUNCATE, TRIGGER, REFERENCES, MAINTAIN ON TABLES TO anon, authenticated, service_role;
