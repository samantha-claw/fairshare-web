-- [DB] #11: remove_member_from_group let an unauthenticated caller remove any member.
--
-- The function is SECURITY DEFINER and its only authorization check was
--
--   IF NOT (
--        EXISTS (SELECT 1 FROM public.groups WHERE id = _group_id AND owner_id = auth.uid()) OR
--        _user_id = auth.uid()
--   ) THEN RAISE ...
--
-- With no JWT the caller is anon and auth.uid() is NULL. The EXISTS is false, `_user_id = NULL` is
-- NULL, `false OR NULL` is NULL and `NOT NULL` is NULL, which plpgsql treats as false: the exception
-- never fired and the DELETE ran. Anyone holding the anon key could strip any non-owner member from
-- any group by id, member or not, and the removed member's expenses and splits stayed behind.
--
-- #13 removed anon's EXECUTE on this function, which closes the reachable path. It does not fix the
-- check: this function bypasses RLS by design, so its own check is the only thing between a caller
-- and the rows.
--
-- What changes:
--   1. An explicit NULL-caller guard, before anything else runs.
--   2. A NULL-argument guard. A NULL _user_id made the DELETE match no row and the function report
--      success for a call it did not perform, which is the same silent-success shape as the bug.
--   3. The authorization decision is computed into two non-null booleans, so the OR cannot collapse
--      to NULL and the exception cannot be skipped.
--
-- The messages the app shows are unchanged: both existing raises keep their exact Arabic text, and
-- the new 'Not authenticated' one matches the guard delete_my_account already uses.
--
-- Grants are deliberately unchanged: #13 (4943b8d) already revoked PUBLIC/anon EXECUTE and granted
-- it to authenticated, and CREATE OR REPLACE keeps the existing ACL. The guard below asserts that
-- state rather than repeating it.

CREATE OR REPLACE FUNCTION public.remove_member_from_group(_group_id uuid, _user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_caller   UUID := auth.uid();
    v_is_owner BOOLEAN;
    v_is_self  BOOLEAN;
BEGIN
    -- #11: without this, a NULL auth.uid() turns the check below into NULL, which plpgsql treats as
    -- false, so the check is skipped and the DELETE still runs.
    IF v_caller IS NULL THEN
        RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
    END IF;

    -- A NULL argument falls through the same way: no row matches, nothing is deleted, and the caller
    -- is told it worked.
    IF _group_id IS NULL OR _user_id IS NULL THEN
        RAISE EXCEPTION 'Invalid member or group id' USING ERRCODE = '22004';
    END IF;

    -- Both of these are non-null now, so `v_is_owner OR v_is_self` cannot evaluate to NULL.
    v_is_owner := EXISTS (
        SELECT 1 FROM public.groups WHERE id = _group_id AND owner_id = v_caller
    );
    v_is_self := (_user_id = v_caller);

    -- التأكد من أن الشخص الذي يحذف هو المالك، أو أن العضو يغادر بنفسه
    IF NOT (v_is_owner OR v_is_self) THEN
        RAISE EXCEPTION 'ليس لديك صلاحية لحذف هذا العضو.' USING ERRCODE = '42501';
    END IF;

    -- منع المالك من حذف نفسه (يجب أن ينقل الملكية أو يحذف المجموعة بالكامل)
    IF EXISTS (SELECT 1 FROM public.groups WHERE id = _group_id AND owner_id = _user_id) THEN
        RAISE EXCEPTION 'لا يمكن لمالك المجموعة المغادرة. قم بحذف المجموعة بدلاً من ذلك.' USING ERRCODE = '42501';
    END IF;

    -- تنفيذ الحذف
    DELETE FROM public.group_members WHERE group_id = _group_id AND user_id = _user_id;
END;
$function$;

-- Guard: runs on every apply, so the CI Migrations job and any later apply fail instead of quietly
-- restoring the unguarded version. A CREATE OR REPLACE in a future migration is how this comes back.
DO $$
DECLARE
  v_def  text;
  v_proc oid := 'public.remove_member_from_group(uuid, uuid)'::regprocedure;
BEGIN
  SELECT pg_get_functiondef(v_proc) INTO v_def;

  IF position('Not authenticated' in v_def) = 0 THEN
    RAISE EXCEPTION 'remove_member_from_group has no NULL-caller guard: #11 is open again';
  END IF;

  IF position('v_is_owner OR v_is_self' in v_def) = 0 THEN
    RAISE EXCEPTION 'remove_member_from_group no longer decides authorization through non-null booleans';
  END IF;

  IF position('_group_id IS NULL' in v_def) = 0 THEN
    RAISE EXCEPTION 'remove_member_from_group does not reject NULL arguments';
  END IF;

  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_proc) THEN
    RAISE EXCEPTION 'remove_member_from_group is no longer SECURITY DEFINER';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc WHERE oid = v_proc AND 'search_path=public' = ANY(proconfig)
  ) THEN
    RAISE EXCEPTION 'remove_member_from_group lost its pinned search_path';
  END IF;

  IF NOT has_function_privilege('authenticated', v_proc, 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated lost EXECUTE on remove_member_from_group';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     AND has_function_privilege('anon', v_proc, 'EXECUTE') THEN
    RAISE EXCEPTION 'anon can execute remove_member_from_group';
  END IF;
END
$$;
