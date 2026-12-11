-- [DB] rollback for 20261211170000_harden_remove_member_from_group.sql
--
-- Puts remove_member_from_group back to the definition the baseline shipped, byte for byte. While it
-- is applied, #11 is open again: a caller with no JWT has auth.uid() = NULL, `false OR NULL` is
-- NULL, `NOT NULL` is NULL, plpgsql treats that as false, and the DELETE runs for any member of any
-- group. Do not run this against a database where anon can still execute the function.

CREATE OR REPLACE FUNCTION public.remove_member_from_group(_group_id uuid, _user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
    -- التأكد من أن الشخص الذي يحذف هو المالك، أو أن العضو يغادر بنفسه
    IF NOT (
        EXISTS (SELECT 1 FROM public.groups WHERE id = _group_id AND owner_id = auth.uid()) OR
        _user_id = auth.uid()
    ) THEN
        RAISE EXCEPTION 'ليس لديك صلاحية لحذف هذا العضو.';
    END IF;

    -- منع المالك من حذف نفسه (يجب أن ينقل الملكية أو يحذف المجموعة بالكامل)
    IF EXISTS (SELECT 1 FROM public.groups WHERE id = _group_id AND owner_id = _user_id) THEN
        RAISE EXCEPTION 'لا يمكن لمالك المجموعة المغادرة. قم بحذف المجموعة بدلاً من ذلك.';
    END IF;

    -- تنفيذ الحذف
    DELETE FROM public.group_members WHERE group_id = _group_id AND user_id = _user_id;
END;
$function$;
