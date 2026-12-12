-- [DB] rollback for 20261212080000_find_user_by_exact_username.sql
--
-- Removes the exact-name lookup and nothing else. `search_users_by_username` and the `profiles` read
-- policies are not touched by the migration and are not touched here, so after this the friend
-- search is back to public profiles only, which is #105's symptom.

DROP FUNCTION IF EXISTS public.find_user_by_exact_username(text);
