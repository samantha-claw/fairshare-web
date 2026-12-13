-- [DB] Rollback for #124: put account deletion back the way it was.
--
-- Three things go back: the money foreign keys cascade again, `profiles.deleted_at` is dropped, and
-- `delete_my_account()` returns to the #90/#123 body, which deletes the auth user and therefore
-- cascades the ledger away.
--
-- READ THAT SECOND HALF BEFORE APPLYING IT. Restoring the cascading function restores the behaviour
-- that made #124 necessary: a deletion removes the expenses the user paid, the splits they owed and
-- the settlements they were party to, which changes other members' balances. The wall that blocked it
-- comes back with the body, so the path is only reachable for a user with no shared money history -
-- but the wall is a check inside the function, not an invariant of the schema. If this rollback is
-- ever applied, apply it for a code reason, not to make a deletion work.

-- 1. The function, byte-identical to the #123 body.
CREATE OR REPLACE FUNCTION public.delete_my_account()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_id UUID := auth.uid();
  v_debt_amount NUMERIC;
  v_owns_groups BOOLEAN;
  v_has_shared_money BOOLEAN;
BEGIN
  -- 1. التأكد من تسجيل الدخول
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- 2. التأكد إن المستخدم مش مالك لأي مجموعة (owner)
  SELECT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE user_id = v_user_id AND role = 'owner'
) INTO v_owns_groups;

  IF v_owns_groups THEN
    RAISE EXCEPTION 'CANNOT_DELETE_OWNS_GROUPS';
  END IF;

  -- 3. حساب الديون اللي على المستخدم من جدول settlements (استخدمنا from_user)
  SELECT COALESCE(SUM(amount), 0) INTO v_debt_amount
  FROM public.settlements
  WHERE from_user = v_user_id AND status = 'pending';

  IF v_debt_amount > 0 THEN
    RAISE EXCEPTION 'CANNOT_DELETE_HAS_DEBT';
  END IF;

  -- #90 review: deleting the account cascades from profiles, and every money row points at profiles:
  -- expenses.paid_by/created_by, expense_splits.user_id, settlements.from/to/created_by and
  -- group_members.user_id are all ON DELETE CASCADE. On a shared ledger that deletes the expenses this
  -- user paid together with the other members' splits inside them, deletes the splits they owed, and
  -- leaves expenses whose splits no longer sum - the residual group_balances reports and
  -- simplify_group_debts refuses. A pending settlement is only one instance of that, so the guard is
  -- the whole money history in any group that has another member.
  SELECT EXISTS (
    SELECT 1
    FROM public.expenses e
    WHERE (
        e.paid_by = v_user_id
        OR e.created_by = v_user_id
        OR EXISTS (
          SELECT 1 FROM public.expense_splits es
          WHERE es.expense_id = e.id AND es.user_id = v_user_id
        )
      )
      AND EXISTS (
        SELECT 1 FROM public.group_members gm
        WHERE gm.group_id = e.group_id AND gm.user_id <> v_user_id
      )
  ) OR EXISTS (
    SELECT 1
    FROM public.settlements s
    WHERE (s.from_user = v_user_id OR s.to_user = v_user_id OR s.created_by = v_user_id)
      AND EXISTS (
        SELECT 1 FROM public.group_members gm
        WHERE gm.group_id = s.group_id AND gm.user_id <> v_user_id
      )
  ) INTO v_has_shared_money;

  IF v_has_shared_money THEN
    RAISE EXCEPTION 'CANNOT_DELETE_HAS_SHARED_MONEY' USING ERRCODE = '23514';
  END IF;

  -- 4. إخفاء بيانات المستخدم من جدول profiles
  UPDATE public.profiles
  SET
    username = 'deleted_user_' || LEFT(v_user_id::TEXT, 8),
    full_name = '[Deleted User]',
    display_name= '[Deleted User]',
    avatar_url = NULL,
    bio = '',
    is_public = false,
    updated_at = now()
  WHERE id = v_user_id;

  -- 5. إزالته من كل المجموعات (كعضو عادي)
  DELETE FROM public.group_members WHERE user_id = v_user_id AND role != 'owner';

  -- 6. مسح الصداقات والإشعارات الخاصة بيه
  DELETE FROM public.friendships WHERE requester_id = v_user_id OR receiver_id = v_user_id;
  DELETE FROM public.notifications WHERE user_id = v_user_id;

  -- 7. أخيراً، حذف حسابه الأساسي من نظام الدخول
  DELETE FROM auth.users WHERE id = v_user_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.delete_my_account() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.delete_my_account() FROM anon;
GRANT EXECUTE ON FUNCTION public.delete_my_account() TO authenticated;

-- 2. The money foreign keys cascade again ------------------------------------------------------
ALTER TABLE public.expenses
  DROP CONSTRAINT expenses_paid_by_fkey,
  ADD CONSTRAINT expenses_paid_by_fkey FOREIGN KEY (paid_by) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE public.expenses
  DROP CONSTRAINT expenses_created_by_fkey,
  ADD CONSTRAINT expenses_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE public.expense_splits
  DROP CONSTRAINT expense_splits_user_id_fkey,
  ADD CONSTRAINT expense_splits_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE public.settlements
  DROP CONSTRAINT settlements_from_user_fkey,
  ADD CONSTRAINT settlements_from_user_fkey FOREIGN KEY (from_user) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE public.settlements
  DROP CONSTRAINT settlements_to_user_fkey,
  ADD CONSTRAINT settlements_to_user_fkey FOREIGN KEY (to_user) REFERENCES public.profiles(id) ON DELETE CASCADE;

ALTER TABLE public.settlements
  DROP CONSTRAINT settlements_created_by_fkey,
  ADD CONSTRAINT settlements_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE CASCADE;

-- 3. The column goes ---------------------------------------------------------------------------
-- No data is lost that was not already lost by the rollback above: `deleted_at` only ever marked rows
-- whose accounts were deleted under the #124 function, and those rows keep the anonymised username and
-- display name this column was added to describe.
ALTER TABLE public.profiles DROP COLUMN deleted_at;
