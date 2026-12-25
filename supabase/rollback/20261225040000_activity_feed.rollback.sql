-- Rollback for 20261225040000_activity_feed (#662).
--
-- Drops the read. It is a pure function of `activity_log` and `groups` and holds no state, so there is
-- no data to reverse: nothing wrote through it and nothing was stored by it.
--
-- The app calls it from `hooks/use-activity-feed.ts`, which is #666's and not merged with this file, so
-- a rollback before #666 lands breaks nothing; a rollback after it needs #666 reverted in the same
-- breath, and that is the order this comment asks for.

DROP FUNCTION IF EXISTS public.activity_feed(uuid, timestamptz, uuid, integer, timestamptz);
