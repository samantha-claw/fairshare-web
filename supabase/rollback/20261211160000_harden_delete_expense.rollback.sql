-- [DB] rollback for 20261211160000_harden_delete_expense.sql
--
-- Puts delete_expense back to the definition the baseline shipped, byte for byte. While it is
-- applied, #10 is open again: a caller with no JWT has auth.uid() = NULL, the permission check
-- evaluates to NULL, plpgsql treats that as false, and the function deletes any expense by id. Do not
-- run this against a database that anon can still execute the function on.

CREATE OR REPLACE FUNCTION public.delete_expense(_expense_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_created_by UUID;
    v_owner_id UUID;
BEGIN
    -- جلب معلومات المصروف والمجموعة
    SELECT e.created_by, g.owner_id INTO v_created_by, v_owner_id
    FROM public.expenses e
    JOIN public.groups g ON e.group_id = g.id
    WHERE e.id = _expense_id;

    -- التحقق من الصلاحيات
    IF auth.uid() != v_created_by AND auth.uid() != v_owner_id THEN
        RAISE EXCEPTION 'ليس لديك صلاحية لحذف هذا المصروف.';
    END IF;

    -- حذف التقسيمات أولاً ثم حذف المصروف
    DELETE FROM public.expense_splits WHERE expense_id = _expense_id;
    DELETE FROM public.expenses WHERE id = _expense_id;
END;
$function$;
