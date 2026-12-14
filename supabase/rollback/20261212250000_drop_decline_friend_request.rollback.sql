-- [DB] Rollback for #175: put `decline_friend_request(uuid)` back exactly as it was.
--
-- The body and the pin are the ones the function had in the chain: the baseline created it with
-- `SET search_path TO 'public'` and `20261211200000_pin_search_path_secdef.sql` corrected that to
-- `'public', pg_temp`, so the restored version carries the corrected pin. Restoring the unpinned
-- version would reintroduce a defect that migration exists to fix.
--
-- THE REVOKE IS NOT OPTIONAL. On a fresh stack the default ACLs grant EXECUTE on every new function to
-- `anon`, `authenticated` and `service_role` (#13, #14). A plain `CREATE OR REPLACE` here would
-- therefore hand the client roles a grant the original never had, which is precisely the state #175
-- says must never exist: an ungranted, untested rule that deletes accepted friendships too. So the
-- rollback reproduces the original ACL, not just the original body.

CREATE OR REPLACE FUNCTION public.decline_friend_request(request_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', pg_temp
AS $function$
BEGIN
    DELETE FROM public.friendships
    WHERE id = request_id
    AND (receiver_id = auth.uid() OR requester_id = auth.uid());

    -- ملاحظة: جعلنا المسح متاحاً للمستقبل أو المرسل (لإلغاء الطلب)
END;
$function$;

REVOKE ALL ON FUNCTION public.decline_friend_request(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.decline_friend_request(uuid) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.decline_friend_request(uuid) TO service_role;
