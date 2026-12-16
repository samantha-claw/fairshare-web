-- Rollback for 20261212380000_create_group_rpc.sql.
--
-- Drops the function. It creates no data of its own: groups made through it are ordinary groups and
-- stay, which is deliberate - deleting them on a rollback would delete real groups with their members
-- and expenses. Rolling back only means the app can no longer create a group through this RPC, so it
-- must roll back together with the app half that calls it.

DROP FUNCTION IF EXISTS public.create_group(text, text, text, uuid[]);
