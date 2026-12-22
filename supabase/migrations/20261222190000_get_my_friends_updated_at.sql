-- [DB] #339: `get_my_friends` returns a timestamp the friends page can sort on, so "Recent" is not a
-- no-op. The column is `friendship_updated_at`, not `created_at`, and that difference is the point.
--
-- THE DEFECT. The friends page offers an A-Z / Recent sort. The Recent branch reads a timestamp from
-- each friend row and compares them; the function returned four columns and no timestamp, so every
-- comparison was `NaN`, `Array.prototype.sort` treats `NaN` as 0, and the list never moved.
--
-- WHY updated_at AND NOT created_at. "Recently added" in the UI means "became a friend recently", not
-- "asked recently": a request sent in October and accepted yesterday belongs at the top, and a
-- creation timestamp puts it in October. `friendships` has no acceptance timestamp, so this returns
-- `COALESCE(updated_at, created_at)` - the last change to the friendship row.
--
-- WHAT THAT PROXY COSTS, WRITTEN DOWN. It moves on ANY future update to that row, not only on
-- acceptance: whoever later adds a note column, a mute flag or a re-request that writes `friendships`
-- will silently reorder the friends list. And it is not "friends since" - nothing in this schema
-- records when a friendship became accepted. If the product wants that, it is a new column written at
-- the acceptance transition plus a backfill decision for existing rows, not this migration.
--
-- THE COALESCE IS BELT AND BRACES. `friendships.updated_at` is NOT NULL today, so it never fires. It is
-- there because a bare `updated_at` under `ORDER BY ... DESC` sends NULLs to the end, so the day
-- someone makes that column nullable, "recently added" would quietly become "least recently added"
-- for those rows - a worse failure than the one being fixed.
--
-- THE NAME. `friendship_updated_at`, not `created_at`: a caller reading `created_at` would assume
-- creation time and be wrong on exactly the rows this exists to fix. The friends page sorts on
-- `friendship_updated_at`; that is the contract for the app half.
--
-- WHY THE FUNCTION IS DROPPED RATHER THAN REPLACED. `CREATE OR REPLACE FUNCTION` cannot change a
-- return type, and appending a column is a return-type change. The drop takes the grants with it, so
-- they are re-stated below - a drop that forgot them would take the function away from
-- `authenticated` and break the page in a way no SQL test here would see. `SET search_path` matches
-- what `20261211200000_pin_search_path_secdef` requires; the repo's own `search_path_pin.sql` fails
-- without it. The plpgsql functions that call `get_my_friends()` inside their bodies
-- (`get_friends_to_invite`) carry no catalogue dependency on it, so nothing cascades - and the suite
-- calls that function afterwards to prove it.
--
-- APPENDED, NOT INSERTED. The column goes last so a positional reader keeps working, and every
-- existing caller names its columns.
--
-- NO ORDERING IS ADDED. The function returns a set; the page sorts. Sorting here would change what
-- every other caller sees, including the invite picker, for a reason that belongs to one screen.

DROP FUNCTION IF EXISTS public.get_my_friends();

CREATE FUNCTION public.get_my_friends()
 RETURNS TABLE(
   friend_id uuid,
   friend_username text,
   friend_display_name text,
   friend_avatar_url text,
   friendship_updated_at timestamp with time zone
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
        -- #339: the last change to the friendship row, the closest thing this schema has to
        -- "became a friend". One row per accepted friendship, so one candidate per friend.
        COALESCE(f.updated_at, f.created_at) AS friendship_updated_at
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
  '#339: the caller''s accepted friends, with friendship_updated_at - the last change to the friendship row, a proxy for "became a friend recently" because no acceptance timestamp exists. Appended column; callers that name their columns are unaffected.';
