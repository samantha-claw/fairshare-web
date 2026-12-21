-- Rollback for 20261221160000_group_name_max_80 (#296).
--
-- Puts the column's limit back to 100, which is what it was before. Nothing else refers to the
-- constraint: `create_group` still refuses above 80 and the app still caps at 80, so a rollback
-- reopens the gap between the column and every path that writes it - which is the state this
-- migration closed - and it does not change any stored name.
--
-- Safe in the other direction too: every name written while the 80 rule was in force is 80 or fewer
-- characters, so a 100 limit accepts all of them.

ALTER TABLE public.groups DROP CONSTRAINT IF EXISTS group_name_length;

ALTER TABLE public.groups
  ADD CONSTRAINT group_name_length
  CHECK (char_length(name) >= 1 AND char_length(name) <= 100);
