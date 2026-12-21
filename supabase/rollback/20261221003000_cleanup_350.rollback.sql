-- [DB] Rollback for #350: the duplicate notifications index comes back, the six indexes go, and
-- get_friends_to_invite returns to trusting the group id it is handed.
--
-- The function is restored first, before its dependencies are touched, so there is no moment where the
-- gate exists without the function that carries it or the reverse.

CREATE OR REPLACE FUNCTION public.get_friends_to_invite(_group_id uuid)
RETURNS TABLE(friend_id uuid, friend_username text, friend_display_name text, friend_avatar_url text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
    RETURN QUERY
    SELECT
        f.friend_id,
        f.friend_username,
        f.friend_display_name,
        f.friend_avatar_url
    FROM get_my_friends() f
    WHERE f.friend_id NOT IN (
        SELECT user_id FROM public.group_members WHERE group_id = _group_id AND left_at IS NULL
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_friends_to_invite(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_friends_to_invite(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_friends_to_invite(uuid) TO authenticated;

DROP INDEX IF EXISTS public.expenses_created_by_idx;
DROP INDEX IF EXISTS public.settlements_created_by_idx;
DROP INDEX IF EXISTS public.group_invites_created_by_idx;
DROP INDEX IF EXISTS public.notifications_actor_id_idx;
DROP INDEX IF EXISTS public.balances_archive_from_user_idx;
DROP INDEX IF EXISTS public.balances_archive_to_user_idx;

CREATE INDEX IF NOT EXISTS idx_notif_user_unread ON public.notifications (user_id) WHERE is_read = false;
