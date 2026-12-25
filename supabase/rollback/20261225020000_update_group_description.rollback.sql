-- [DB] Rollback for 20261225020000_update_group_description.sql.
--
-- Drops the function, so the description can only be written the way it could before: once, at create
-- time. No data is touched - the migration only ever wrote inside the function, and a description that
-- was already changed stays a fact in `groups.description` and in `activity_log`. Dropping the function
-- does not and cannot undo it.
--
-- The `group_updated` action it logs is the value `change_group_currency` already uses, so nothing
-- about the enum changes in either direction.

DROP FUNCTION IF EXISTS public.update_group_description(uuid, text);
