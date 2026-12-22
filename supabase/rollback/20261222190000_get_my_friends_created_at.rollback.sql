-- Rollback for 20261222190000_get_my_friends_created_at (#339).
--
-- Puts `get_my_friends` back to the four columns the baseline defined, with the same body and the same
-- grants. Dropped and recreated rather than replaced, for the same reason the migration drops it: a
-- return type cannot be changed in place. Nothing reads the extra column after this, and the friends
-- page's Recent sort goes back to being a no-op - which is the state this rollback restores.

DROP FUNCTION IF EXISTS public.get_my_friends();

CREATE FUNCTION public.get_my_friends()
 RETURNS TABLE(friend_id uuid, friend_username text, friend_display_name text, friend_avatar_url text)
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
        p.avatar_url AS friend_avatar_url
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
