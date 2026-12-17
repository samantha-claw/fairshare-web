-- [DB] Rollback for #275: the preview goes back to six columns and no member count.
--
-- Restores exactly the body that shipped in 20261212340000_invite_tokens_move_off_groups.sql, so a
-- rollback leaves the database as it was before the member count was added: same columns, same
-- token check, same grants.

DROP FUNCTION IF EXISTS public.get_group_preview_with_token(uuid, uuid);

CREATE FUNCTION public.get_group_preview_with_token(p_group_id uuid, p_token uuid)
 RETURNS TABLE(
   id uuid,
   name text,
   currency text,
   owner_id uuid,
   owner_display_name text,
   owner_avatar_url text
 )
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  RETURN QUERY
  SELECT g.id, g.name, g.currency, g.owner_id,
         p.display_name, p.avatar_url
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
