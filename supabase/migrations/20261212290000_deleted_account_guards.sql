-- [DB] #124: a deleted account cannot be admitted to a new group, expense or settlement.
--
-- WHAT WAS WRONG. `delete_my_account` (this branch) keeps the profile row on purpose, because the
-- ledger needs its owner. That removed the accident that was protecting the money paths: on `main` the
-- profile cascades away with the auth row, so `group_members.user_id`'s foreign key refuses an insert
-- naming a deleted account. Keep the row - the whole point of #124 - and nothing refuses it.
--
-- Measured on this branch before this migration, as a group owner, after `delete_my_account()` ran as
-- the other user:
--
--   1. delete the account                          -> ok   (profile kept, deleted_at set)
--   2. re-add the deleted account to the group      -> ok   INSERT INTO group_members
--   3. add a new expense with them as a split       -> ok   add_expense_custom_split
--   4. state: membership_rows=1, split_rows=1
--
-- The owner's rule is that a deleted account cannot be added to a new expense or a new group. This
-- migration puts that rule where the writes happen, so it covers the RPC, a direct table write and any
-- future path rather than only the one that was found.
--
-- WHAT IT REFUSES, AND WHERE. Four triggers, one function, one predicate (`profiles.deleted_at IS NULL`):
--
--   group_members    INSERT, or UPDATE of user_id       a deleted account cannot join or be re-added
--   expenses         INSERT, or UPDATE of paid_by       a deleted account cannot be a new expense's payer
--   expense_splits   INSERT, or UPDATE of user_id       a deleted account cannot be a split recipient of
--                                                       an expense created after they were deleted
--   settlements      INSERT, or UPDATE of from_user or  a deleted account cannot be a party to a new
--                    to_user                            settlement
--
-- THE LEDGER IS NOT TOUCHED. These are triggers on writes; no row is rewritten, backfilled or deleted.
-- An expense that already names a deleted account keeps its splits and stays readable and settleable,
-- which is the other half of the owner's decision.
--
-- THE ONE PLACE THIS IS DELIBERATELY NARROWER THAN "any write". Editing an existing expense deletes its
-- split rows and re-inserts them, so a blanket refusal on `expense_splits` would make every expense that
-- shares a deleted participant permanently uneditable - a regression, not the rule. The split trigger
-- therefore refuses only when the parent expense was created *strictly after* the account was deleted,
-- which is the difference between "added to a new expense" and "an old expense was edited". An expense
-- whose `created_at` is at or before `deleted_at` re-inserts its splits normally; the comparison is
-- strict so that a row created in the same instant as the deletion is treated as legacy rather than
-- refused.
--
-- THE REFUSAL IS LEGIBLE. SQLSTATE `23514` with the message `CANNOT_ADD_DELETED_ACCOUNT`, the same shape
-- as this branch's `CANNOT_DELETE_HAS_OPEN_BALANCES` refusal: a code the client can match without
-- parsing prose, and a DETAIL carrying the account and the path so a log says which write was refused.
--
-- No signature, grant or policy changes. The rollback drops the four triggers and the two functions.

CREATE OR REPLACE FUNCTION public.assert_account_not_deleted(_user_id uuid, _path text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF _user_id IS NULL THEN
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = _user_id AND p.deleted_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'CANNOT_ADD_DELETED_ACCOUNT'
      USING ERRCODE = '23514',
            DETAIL = format('{"user_id":"%s","path":"%s"}', _user_id, _path);
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.assert_account_not_deleted(uuid, text) FROM PUBLIC, anon, authenticated;

-- One trigger function for all four tables. TG_TABLE_NAME selects the column(s) to check, so the rule
-- lives in one place and a fifth path is a trigger away rather than a fifth copy of the predicate.
CREATE OR REPLACE FUNCTION public.trg_reject_deleted_participant()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_created timestamptz;
  v_deleted timestamptz;
BEGIN
  IF TG_TABLE_NAME = 'group_members' THEN
    PERFORM public.assert_account_not_deleted(NEW.user_id, 'group_members');

  ELSIF TG_TABLE_NAME = 'expenses' THEN
    PERFORM public.assert_account_not_deleted(NEW.paid_by, 'expenses.paid_by');

  ELSIF TG_TABLE_NAME = 'expense_splits' THEN
    -- Only a split on an expense created after the deletion counts as "added to a new expense". See the
    -- header: an edit of an older expense re-inserts its splits and must keep working.
    SELECT p.deleted_at INTO v_deleted FROM public.profiles p WHERE p.id = NEW.user_id;
    IF v_deleted IS NOT NULL THEN
      SELECT e.created_at INTO v_created FROM public.expenses e WHERE e.id = NEW.expense_id;
      IF v_created IS NOT NULL AND v_created > v_deleted THEN
        PERFORM public.assert_account_not_deleted(NEW.user_id, 'expense_splits');
      END IF;
    END IF;

  ELSIF TG_TABLE_NAME = 'settlements' THEN
    PERFORM public.assert_account_not_deleted(NEW.from_user, 'settlements.from_user');
    PERFORM public.assert_account_not_deleted(NEW.to_user, 'settlements.to_user');
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.trg_reject_deleted_participant() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_group_members_no_deleted_account
  BEFORE INSERT OR UPDATE OF user_id ON public.group_members
  FOR EACH ROW EXECUTE FUNCTION public.trg_reject_deleted_participant();

CREATE TRIGGER trg_expenses_no_deleted_payer
  BEFORE INSERT OR UPDATE OF paid_by ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION public.trg_reject_deleted_participant();

CREATE TRIGGER trg_expense_splits_no_deleted_account
  BEFORE INSERT OR UPDATE OF user_id ON public.expense_splits
  FOR EACH ROW EXECUTE FUNCTION public.trg_reject_deleted_participant();

CREATE TRIGGER trg_settlements_no_deleted_account
  BEFORE INSERT OR UPDATE OF from_user, to_user ON public.settlements
  FOR EACH ROW EXECUTE FUNCTION public.trg_reject_deleted_participant();
