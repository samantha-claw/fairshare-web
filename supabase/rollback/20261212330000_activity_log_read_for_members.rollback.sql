-- [DB] Rollback for 20261212330000_activity_log_read_for_members.sql.
--
-- Revokes the SELECT grant, which returns `activity_log` to readable-by-nobody through the client: the
-- policy stays, exactly as it was before, inert. No row is read, written or deleted in either direction.

REVOKE SELECT ON public.activity_log FROM authenticated;
