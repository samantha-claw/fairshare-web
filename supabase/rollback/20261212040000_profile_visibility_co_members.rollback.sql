-- [DB] rollback for 20261212040000_profile_visibility_co_members.sql
--
-- Removes the co-member read and the helper behind it, and leaves the profiles SELECT surface as
-- #17 left it: own row, `is_public = true`, accepted friendship. After this, two co-members who are
-- not friends see "User Not Found" for each other again, which is #95's symptom.
--
-- profiles_select_contextual is not touched by the migration and is not touched here.

DROP POLICY IF EXISTS profiles_select_group_participants ON public.profiles;

DROP FUNCTION IF EXISTS public.profile_ids_sharing_group_with_me();
