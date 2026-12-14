-- [DB] Rollback for 20261212300000_deleted_account_lookup_exclusion.sql.
--
-- Restores the three function bodies verbatim as they were before that migration, so a deleted account
-- is findable by exact username and can be sent a friend request again. No data is touched in either
-- direction: the migration only ever added a predicate to three reads and one lookup, it never rewrote
-- a row.

CREATE OR REPLACE FUNCTION public.search_users_by_username(search_term text)
 RETURNS TABLE(id uuid, username text, display_name text, avatar_url text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- Only return minimal data, only for public profiles or friends
  RETURN QUERY
  SELECT p.id, p.username, p.display_name, p.avatar_url
  FROM public.profiles p
  WHERE p.username ILIKE search_term || '%'
    AND p.is_public = true
    AND p.id != auth.uid()
  LIMIT 10; -- Hard limit to prevent enumeration
END;
$function$;

CREATE OR REPLACE FUNCTION public.find_user_by_exact_username(_username text)
 RETURNS TABLE(id uuid, username text, display_name text, avatar_url text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_lookup text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  v_lookup := lower(btrim(coalesce(_username, '')));

  IF v_lookup = '' OR char_length(v_lookup) > 30 THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT p.id, p.username, p.display_name, p.avatar_url
    FROM public.profiles p
   WHERE lower(p.username) = v_lookup
     AND p.id <> auth.uid()
   LIMIT 1;
END;
$function$;

CREATE OR REPLACE FUNCTION public.send_friend_request(target_username text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    target_user_id UUID;
BEGIN
    SELECT id INTO target_user_id FROM public.profiles WHERE username = target_username;

    IF target_user_id IS NULL THEN
        RAISE EXCEPTION 'المستخدم غير موجود.';
    END IF;

    IF target_user_id = auth.uid() THEN
        RAISE EXCEPTION 'لا يمكنك إضافة نفسك كصديق.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.friendships
        WHERE (requester_id = auth.uid() AND receiver_id = target_user_id)
           OR (requester_id = target_user_id AND receiver_id = auth.uid())
    ) THEN
        RAISE EXCEPTION 'يوجد طلب صداقة بالفعل أو أنكما أصدقاء.';
    END IF;

    INSERT INTO public.friendships (requester_id, receiver_id, status)
    VALUES (auth.uid(), target_user_id, 'pending');
END;
$function$;
