-- [DB] Rollback for #19's `push_subscriptions` migration.
--
-- The table is new in this migration, so dropping it returns the schema to its previous state and
-- loses nothing that existed before it. It does lose every row that was written while the migration
-- was applied: a subscription is a browser endpoint, and a user who had push enabled has to enable it
-- again on that browser. That is the cost of the rollback, stated rather than discovered.
--
-- No data is copied anywhere first, deliberately: a subscription row is useless without the matching
-- browser-side subscription, so a backup of it would be a false comfort.

DROP TABLE IF EXISTS public.push_subscriptions;
