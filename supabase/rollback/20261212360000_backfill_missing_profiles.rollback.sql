-- [DB] Rollback for 20261212360000_backfill_missing_profiles.sql.
--
-- Drops the maintenance function. **It does not delete the rows it inserted, and that is deliberate.**
-- A backfilled profile is a correct row for a real user - the person is signed in, and the row is the
-- thing that lets their profile page work at all. Deleting it on a rollback would take the page away
-- from those users again and, if anyone has since edited the row (display name, avatar, bio), would
-- destroy their edits. So the rollback removes the capability to backfill, not the data.
--
-- Nothing else in this migration needs undoing: it added one function and wrote rows into a table
-- that already existed.

DROP FUNCTION IF EXISTS public.backfill_missing_profiles();
