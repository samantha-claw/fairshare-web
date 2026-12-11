-- [DB] rollback for 20261211140000_revoke_public_execute.sql
--
-- A rollback puts the database back where it was, not where it should be, so this restores the
-- default EXECUTE to PUBLIC on every function in public, restores the per-schema default grants
-- that Supabase installs, and removes the explicit grants this migration added. While it is
-- applied, #13 is open again: anyone holding the anon key can call every RPC in this schema,
-- including the ones that mutate money.

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM authenticated, service_role, anon;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO PUBLIC;

ALTER DEFAULT PRIVILEGES GRANT EXECUTE ON FUNCTIONS TO PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated;
