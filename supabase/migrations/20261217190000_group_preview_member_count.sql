-- [DB] #275: the join preview can state the member count without reading a table.
--
-- What went wrong: the join modal counted `group_members` itself, and `members_select` is
-- `user_id = auth.uid() OR is_owner_of(group_id) OR is_member_of(group_id)`, so for the one caller
-- this screen exists for - a stranger holding an invite - the count came back 0 and the screen said
-- "No members yet" on a group that had members.
--
-- The count belongs in the preview RPC, not in a client read: the RPC already validates the token and
-- is SECURITY DEFINER, so the token decides what a stranger may see about this group, and the number
-- they see is the real one.
--
-- MEMBERS WHO HAVE LEFT ARE NOT MEMBERS. `group_members` keeps a departed member's row with `left_at`
-- set - that is what the soft leave is for, so their balance stays visible - so the count filters
-- `left_at IS NULL`, which is what "member" means everywhere else in this schema: get_group_details
-- returns current members and former members separately, and is_active_member_of, leave_group,
-- join_group_securely and the split-weight functions all filter the same way. Counting the raw rows
-- would tell a stranger the group has one more member than its own page lists, on the one screen they
-- see before deciding to join.
--
-- The return type changes, so the function is dropped and recreated rather than replaced. DROP takes
-- the grants with it, so both grants are re-issued below, and `search_path` stays pinned because this
-- is still SECURITY DEFINER.

DROP FUNCTION IF EXISTS public.get_group_preview_with_token(uuid, uuid);

CREATE FUNCTION public.get_group_preview_with_token(p_group_id uuid, p_token uuid)
 RETURNS TABLE(
   id uuid,
   name text,
   currency text,
   owner_id uuid,
   owner_display_name text,
   owner_avatar_url text,
   member_count bigint
 )
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  RETURN QUERY
  SELECT g.id, g.name, g.currency, g.owner_id,
         p.display_name, p.avatar_url,
         (SELECT count(*) FROM public.group_members gm
          WHERE gm.group_id = g.id AND gm.left_at IS NULL)
  FROM public.groups g
  LEFT JOIN public.profiles p ON p.id = g.owner_id
  WHERE g.id = p_group_id
    AND EXISTS (
      SELECT 1
      FROM public.group_invites gi
      WHERE gi.group_id = g.id
        AND gi.token_hash = sha256(convert_to(p_token::text, 'utf8'))
        AND gi.revoked_at IS NULL
        AND gi.expires_at > now()
    );

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid or expired invite token';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_group_preview_with_token(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_group_preview_with_token(uuid, uuid) TO authenticated, service_role;
