-- Rollback for 20261221190000_profiles_username_charset_check (#382).
--
-- Drops the charset constraint from `profiles.username`. Nothing else refers to it: `username_length`
-- was there before and stays, the two unique indexes were there before and stay, and the function
-- `username_charset_ok` belongs to #387 and is left alone. The schema returns to exactly the state it
-- was in - a length rule and two unique indexes, no alphabet rule on the column.
--
-- No data is touched in either direction. Every row written while the rule was in force is inside the
-- alphabet, so dropping the constraint cannot orphan or refuse anything.

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_username_charset;
