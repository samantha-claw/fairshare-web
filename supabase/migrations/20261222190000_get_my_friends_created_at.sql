-- [DB] #339: `get_my_friends` returns the timestamp the friends page sorts on, so "Recent" is not a
-- no-op.
--
-- THE DEFECT. The friends page offers an A-Z / Recent sort (`app/[locale]/dashboard/friends/page.tsx`).
-- The Recent branch reads `created_at` from each row and compares `new Date(b).getTime() -
-- new Date(a).getTime()`; the function returned four columns and `created_at` was not one of them, so
-- every comparison was `NaN`, `Array.prototype.sort` treats `NaN` as 0, and the list never moved. The
-- control was there and did nothing, in either direction.
--
-- WHAT THIS CHANGES, AND WHAT IT DELIBERATELY DOES NOT. One column, `created_at`, appended to the
-- return type - the friendship row's own `created_at`, which is when the request was made. It is not
-- `accepted_at`: `friendships` has no such column, and inventing one would be a different change with
-- a backfill question behind it. If "recently added" should mean "accepted most recently", that is a
-- new column and a new decision, not this migration.
--
-- WHY THE FUNCTION IS DROPPED RATHER THAN REPLACED. `CREATE OR REPLACE FUNCTION` cannot change a
-- return type, and appending a column is a return-type change. So this drops and recreates, which
-- means the grants go with it and are re-stated below - a drop that forgot them would take the
-- function away from `authenticated` and the page would break in a way no test here would see. The
-- plpgsql functions that call `get_my_friends()` inside their bodies (`get_friends_to_invite`) carry
-- no catalogue dependency on it - their bodies are text to PostgreSQL - so nothing cascades; the
-- suite below calls `get_friends_to_invite` after this migration to prove it still works.
--
-- APPENDED, NOT INSERTED. The column goes last so a caller reading positionally keeps working, and
-- every existing caller names its columns (`get_friends_to_invite` selects `friend_display_name` and
-- `friend_avatar_url` by name), so none of them see a change.
--
-- NO ORDERING IS ADDED. The function returns a set; the page sorts. Sorting here would change the
-- order every other caller sees, including the invite picker, for a reason that belongs to one screen.

DROP FUNCTION IF EXISTS public.get_my_friends();

CREATE FUNCTION public.get_my_friends()
 RETURNS TABLE(
   friend_id uuid,
   friend_username text,
   friend_display_name text,
   friend_avatar_url text,
   created_at timestamp with time zone
 )
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
    RETURN QUERY
    SELECT
        p.id AS friend_id,
        p.username AS friend_username,
        COALESCE(p.display_name, p.full_name, p.username) AS friend_display_name,
        p.avatar_url AS friend_avatar_url,
        -- #339: the friendship's own timestamp, which is what the Recent sort compares. One row per
        -- accepted friendship, so there is exactly one candidate per friend.
        f.created_at AS created_at
    FROM public.friendships f
    -- نربط البروفايل بحيث نختار الشخص الذي ليس هو المستخدم الحالي
    JOIN public.profiles p ON (
        (p.id = f.receiver_id AND f.requester_id = auth.uid()) OR
        (p.id = f.requester_id AND f.receiver_id = auth.uid())
    )
    WHERE f.status = 'accepted';
END;
$function$;

REVOKE ALL ON FUNCTION public.get_my_friends() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_my_friends() FROM anon;
GRANT EXECUTE ON FUNCTION public.get_my_friends() TO authenticated;

COMMENT ON FUNCTION public.get_my_friends() IS
  '#339: the caller''s accepted friends, with the friendship''s created_at so the friends page can sort by it. Column appended; callers that name their columns are unaffected.';
