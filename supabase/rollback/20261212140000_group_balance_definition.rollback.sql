-- [DB] rollback for 20261212140000_group_balance_definition.sql
--
-- Removes the one balance definition and the settlement currency, and nothing else. After this the
-- app is back to `get_group_balances`, `get_group_details` and `get_dashboard_data` computing their
-- own balances, and `settlements` has no currency column.
--
-- The readers were never switched by this migration, so nothing else has to be reverted: PR 2 of
-- Step 3 is what points them at the definition, and its own rollback is what restores them.
--
-- Dropping `settlements.currency` discards the backfilled values. They were stamped from each group's
-- current currency, which is a guess for any settlement made before a group-currency change, so
-- nothing of record is lost - but a settlement's bucket cannot be recovered from the row afterwards.

DROP TRIGGER IF EXISTS trg_set_settlement_currency ON public.settlements;
DROP FUNCTION IF EXISTS public.set_settlement_currency();

DROP FUNCTION IF EXISTS public.my_group_balances();
DROP FUNCTION IF EXISTS public.group_balances(uuid);

ALTER TABLE public.settlements DROP CONSTRAINT IF EXISTS settlements_currency_format;
ALTER TABLE public.settlements DROP COLUMN IF EXISTS currency;
