-- [DB] #228: a deleted account is not findable by username, and cannot be sent a friend request.
--
-- WHAT WAS WRONG. `20261212260000_account_deletion_keeps_ledger.sql` stopped `delete_my_account()`
-- deleting the auth user. It anonymises the profile in place instead: `deleted_at = now()`,
-- `is_public = false`, `username = 'deleted_user_' || left(id::text, 8)`, display name NULL. The row
-- stays because the ledger needs its owner, and `20261212290000_deleted_account_guards.sql` then put
-- four triggers on the money and membership writes so a deleted account cannot be admitted to a new
-- group, expense or settlement.
--
-- Nothing covered the two username lookups, which both predate `deleted_at`:
--
--   search_users_by_username    filters `p.is_public = true`. Covered by accident: the deletion clears
--                               that flag. Covered by a proxy, not by the fact.
--   find_user_by_exact_username filters `p.id <> auth.uid()` and nothing else, deliberately, because a
--                               private profile must stay findable by exact username. So a tombstoned
--                               profile comes back to anyone who types its anonymised username.
--   send_friend_request         looks the target up with `WHERE username = target_username` and no
--                               tombstone check, so a request can be created against a deleted account.
--
-- MEASURED, before this migration, on a fresh chain from `main`: the control (a live account found by
-- exact username) passes, and the tombstone assertion fails - the lookup returns the deleted profile.
-- The test in `supabase/tests/deleted_account_lookup.sql` is that measurement, kept.
--
-- WHAT THIS DOES. One predicate in each of the three functions: `deleted_at IS NULL`. The intent is the
-- same in all three, so a reader does not have to work out why one of them tests a different thing, and
-- if a future deletion path forgets to clear `is_public`, the search stays safe instead of silently
-- reopening.
--
-- The exact lookup and the friend request both read as "no such user" rather than as a refusal that
-- names the tombstone. That is deliberate: a distinct refusal would confirm the account existed, which
-- is the thing being protected. `send_friend_request` therefore keeps its existing message.
--
-- WHY THERE IS NO TRIGGER. A trigger would be the belt to this braces if a client could write
-- `friendships` directly. It cannot: `authenticated` holds SELECT, UPDATE and DELETE on `friendships`
-- and no INSERT (`20261211210000_grant_matrix.sql`), so the RPC is the only door into a new row.
-- `search_users_by_username` and `find_user_by_exact_username` are reads, where a predicate is the
-- whole fix.
--
-- WHAT IT DOES TO EXISTING ROWS. Nothing. Three function bodies, no backfill, no data change, no grant
-- change, no policy change. A friendship that already names a deleted account stays where it is and
-- stays readable, like every other row that names a departed member.
--
-- WHAT IT LEAVES ALONE, on purpose. The money paths: a departed member must stay resolvable and
-- settleable (#90, #124), so `create_settlement`, `respond_to_settlement`, `group_balances` and the
-- member pickers keep seeing tombstones. `20261212290000` already governs the writes.
--
-- The rollback restores the three previous bodies verbatim.

-- 1. the prefix search ---------------------------------------------------------------------------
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
    AND p.deleted_at IS NULL
    AND p.id != auth.uid()
  LIMIT 10; -- Hard limit to prevent enumeration
END;
$function$;

-- 2. the exact-username lookup -------------------------------------------------------------------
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

  -- btrim then lower, once, so the comparison is against a single normalised value.
  v_lookup := lower(btrim(coalesce(_username, '')));

  -- Nothing can match: usernames are 3 to 30 characters (username_length), and an empty input is not
  -- a lookup. Returning no rows rather than raising keeps a keystroke from being an error.
  IF v_lookup = '' OR char_length(v_lookup) > 30 THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT p.id, p.username, p.display_name, p.avatar_url
    FROM public.profiles p
   WHERE lower(p.username) = v_lookup
     AND p.deleted_at IS NULL
     AND p.id <> auth.uid()
   LIMIT 1;
END;
$function$;

-- 3. the friend request --------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.send_friend_request(target_username text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    target_user_id UUID;
BEGIN
    -- البحث عن آيدي المستخدم بواسطة اسم المستخدم
    -- #228: a tombstoned profile is not a user to send a request to, and it is not a distinct refusal
    -- either - naming the tombstone would confirm the account existed.
    SELECT id INTO target_user_id
      FROM public.profiles
     WHERE username = target_username
       AND deleted_at IS NULL;

    -- التحقق من وجود المستخدم
    IF target_user_id IS NULL THEN
        RAISE EXCEPTION 'المستخدم غير موجود.';
    END IF;

    -- منع المستخدم من إضافة نفسه
    IF target_user_id = auth.uid() THEN
        RAISE EXCEPTION 'لا يمكنك إضافة نفسك كصديق.';
    END IF;

    -- التحقق مما إذا كان هناك طلب صداقة موجود بالفعل (لتجنب التكرار)
    IF EXISTS (
        SELECT 1 FROM public.friendships
        WHERE (requester_id = auth.uid() AND receiver_id = target_user_id)
           OR (requester_id = target_user_id AND receiver_id = auth.uid())
    ) THEN
        RAISE EXCEPTION 'يوجد طلب صداقة بالفعل أو أنكما أصدقاء.';
    END IF;

    -- إدراج الطلب الجديد
    INSERT INTO public.friendships (requester_id, receiver_id, status)
    VALUES (auth.uid(), target_user_id, 'pending');
END;
$function$;

-- Grants are unchanged by CREATE OR REPLACE; restated so the file reads as the whole contract.
REVOKE ALL ON FUNCTION public.search_users_by_username(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.find_user_by_exact_username(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.send_friend_request(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_users_by_username(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.find_user_by_exact_username(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.send_friend_request(text) TO authenticated;
