-- [DB] #10: delete_expense let an unauthenticated caller delete any expense.
--
-- The function is SECURITY DEFINER and its only authorization check was
--
--   IF auth.uid() != v_created_by AND auth.uid() != v_owner_id THEN RAISE ...
--
-- With no JWT the caller is anon and auth.uid() is NULL. Both comparisons evaluate to NULL, the AND
-- evaluates to NULL, and plpgsql treats a NULL condition as false, so the exception never fired.
-- Anyone holding the project's anon key could delete any expense by id, in any group, member or not.
-- #13 removed anon's EXECUTE on this function, which closes the reachable path, but the check itself
-- is still wrong: this function bypasses RLS by design, so its own check is the only thing between a
-- caller and the rows, and it must not depend on a grant for a later migration or a future caller.
--
-- What changes:
--   1. An explicit NULL-caller guard, so the check cannot be skipped by a caller with no JWT.
--   2. The comparison is NULL-safe (IS DISTINCT FROM). created_by and owner_id are NOT NULL today,
--      so this is defensive: it means a future nullable column cannot turn the check into a NULL
--      that passes.
--   3. A missing expense raises instead of reporting success after deleting nothing. Before this,
--      calling it with an id that does not exist returned without error, which is also what an
--      unauthorized call looked like from the outside.
--
-- Grants are deliberately unchanged here: #13 (4943b8d) already revoked PUBLIC/anon EXECUTE and
-- granted it to authenticated for this function, and CREATE OR REPLACE keeps the existing ACL. The
-- guard below asserts that state so this migration fails loudly rather than quietly widening it.

CREATE OR REPLACE FUNCTION public.delete_expense(_expense_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_caller     UUID := auth.uid();
    v_created_by UUID;
    v_owner_id   UUID;
BEGIN
    -- #10: without this guard a NULL auth.uid() makes the permission check below NULL, and plpgsql
    -- treats NULL as false, so the check is skipped entirely.
    IF v_caller IS NULL THEN
        RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
    END IF;

    -- جلب معلومات المصروف والمجموعة
    SELECT e.created_by, g.owner_id INTO v_created_by, v_owner_id
    FROM public.expenses e
    JOIN public.groups g ON e.group_id = g.id
    WHERE e.id = _expense_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'المصروف غير موجود.' USING ERRCODE = 'P0002';
    END IF;

    -- التحقق من الصلاحيات
    -- IS DISTINCT FROM keeps this NULL-safe: a NULL created_by or owner_id must deny, not pass.
    IF v_caller IS DISTINCT FROM v_created_by AND v_caller IS DISTINCT FROM v_owner_id THEN
        RAISE EXCEPTION 'ليس لديك صلاحية لحذف هذا المصروف.' USING ERRCODE = '42501';
    END IF;

    -- حذف التقسيمات أولاً ثم حذف المصروف
    DELETE FROM public.expense_splits WHERE expense_id = _expense_id;
    DELETE FROM public.expenses WHERE id = _expense_id;
END;
$function$;

-- Guard: runs on every apply, so the CI Migrations job and any later apply fail instead of quietly
-- restoring the unguarded version. A CREATE OR REPLACE in a future migration is exactly how this
-- bug would come back.
DO $$
DECLARE
  v_def   text;
  v_proc  oid := 'public.delete_expense(uuid)'::regprocedure;
BEGIN
  SELECT pg_get_functiondef(v_proc) INTO v_def;

  IF position('Not authenticated' in v_def) = 0 THEN
    RAISE EXCEPTION 'delete_expense has no NULL-caller guard: #10 is open again';
  END IF;

  IF position('IS DISTINCT FROM' in v_def) = 0 THEN
    RAISE EXCEPTION 'delete_expense authorization check is not NULL-safe';
  END IF;

  IF position('NOT FOUND' in v_def) = 0 THEN
    RAISE EXCEPTION 'delete_expense does not fail when the expense does not exist';
  END IF;

  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_proc) THEN
    RAISE EXCEPTION 'delete_expense is no longer SECURITY DEFINER';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid = v_proc AND 'search_path=public' = ANY(proconfig)
  ) THEN
    RAISE EXCEPTION 'delete_expense lost its pinned search_path';
  END IF;

  -- Grants: #13's end state, asserted rather than repeated.
  IF NOT has_function_privilege('authenticated', v_proc, 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated lost EXECUTE on delete_expense';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     AND has_function_privilege('anon', v_proc, 'EXECUTE') THEN
    RAISE EXCEPTION 'anon can execute delete_expense';
  END IF;
END
$$;
