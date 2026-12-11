-- [DB] rollback for 20261211210000_grant_matrix.sql
--
-- Restores the strict pre-#14 table state: no SELECT, INSERT, UPDATE or DELETE for `anon` or
-- `authenticated` on any public table, and full DML for `service_role`. That is exactly the state Dev
-- is in today and the state #54's revokes leave behind, so rolling back reopens #14 rather than
-- handing anyone a privilege they did not have.
--
-- Two deliberate omissions, both stated rather than silent:
--
--   1. The DEFAULT PRIVILEGES are not restored to Supabase's blanket form (ALL on tables for anon,
--      authenticated and service_role). Those defaults are the reason a new table reopened the hole
--      every time one was added, and putting them back would recreate the defect this migration
--      exists to close. A rollback that re-arms the hole is not a rollback.
--   2. On a fresh stack the tables were born with `arwd` for anon and authenticated, so the
--      pre-migration state there was wider than what this restores. Restoring the wider one is not
--      offered: the stricter state is the safe direction, and it is what the app has been running
--      against on Dev all along.
--
-- While this is applied, every direct table query in the app fails with "permission denied for
-- table" and the RLS policies are inert again, which is the definition of #14 being open.

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO service_role;
