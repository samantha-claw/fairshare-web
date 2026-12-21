-- Rollback for 20261221060000_currency_allow_list (#391 part 4).
--
-- Drops the three allow-list constraints and the function behind them. Nothing else in the schema
-- refers to either: the format rules (`groups.currency_code_format`, `expenses.currency_format`,
-- `settlements_currency_format`) were there before this migration and stay, so the schema returns to
-- exactly the state it was in - three columns with a shape rule and no allow-list.
--
-- No data is touched in either direction. This migration only ever added a rule about new writes; a
-- row written while the rule was in force still holds a code from the twenty, which the format rule
-- alone accepts, so dropping the constraint cannot orphan or refuse anything.

ALTER TABLE public.groups      DROP CONSTRAINT IF EXISTS groups_currency_allow_list;
ALTER TABLE public.expenses    DROP CONSTRAINT IF EXISTS expenses_currency_allow_list;
ALTER TABLE public.settlements DROP CONSTRAINT IF EXISTS settlements_currency_allow_list;

DROP FUNCTION IF EXISTS public.currency_code_supported(text);
