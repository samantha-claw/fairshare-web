-- [DB] Rollback for 20261212320000_transfer_group_ownership.sql.
--
-- Drops the two functions, so ownership can only change the way it could before: not at all from the
-- client. No data is touched - the migration only ever wrote inside the function, and a transfer that
-- already happened stays a fact in `groups.owner_id`, `group_members.role` and `activity_log`. Dropping
-- the function does not and cannot undo it.
--
-- The `ownership_transferred` value on `activity_action` is left in place: Postgres cannot remove an
-- enum value, and removing it would be a rewrite of the enum rather than a rollback. Any row that
-- already recorded a transfer keeps its action.

DROP FUNCTION IF EXISTS public.group_transfer_candidates(uuid);
DROP FUNCTION IF EXISTS public.transfer_group_ownership(uuid, uuid);
