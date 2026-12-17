-- [DB] Rollback for #250: the group-delete guard comes off.
--
-- Removes the trigger and the function. `groups` goes back to being deletable by its owner under the
-- `groups_delete` policy, whatever rows are attached - which is the state this migration exists to end,
-- so roll it back only if the guard itself is wrong.

DROP TRIGGER IF EXISTS trg_guard_group_delete ON public.groups;
DROP FUNCTION IF EXISTS public.guard_group_delete();
