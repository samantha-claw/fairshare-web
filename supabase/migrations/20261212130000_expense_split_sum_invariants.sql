-- [DB] #56 + RFC #1 item 1: the split-sum invariant, enforced at commit, and a guard against an
-- expense's currency being changed underneath its stored amounts.
--
-- WHAT THIS ADDS
--
--  1. A deferred constraint trigger on expense_splits (INSERT, UPDATE, DELETE) that asserts, at
--     commit, that SUM(expense_splits.amount) equals the parent expense's amount. No tolerance.
--  2. A deferred constraint trigger on expenses (INSERT, UPDATE OF amount) that asserts the same
--     thing from the other side, so an UPDATE of expenses.amount cannot leave the splits behind.
--     The column list is deliberate and matches docs/DECISIONS.md: an update that does not touch
--     the amount cannot change the invariant, so it does not queue a check.
--  3. A BEFORE UPDATE guard on expenses that refuses to change an expense's currency. The amounts
--     are stored in that currency; changing it reinterprets every split without touching one of
--     them, which is a silent rewrite of what everybody owes.
--
--     The guard has one deliberate escape hatch, because a currency change is sometimes the correct
--     repair (an expense written in the wrong currency). A transaction that means it sets
--         SET LOCAL fairshare.allow_expense_currency_rewrite = 'on';
--     and the guard lets the change through. Nothing in the app can set a GUC - PostgREST issues DML,
--     not session commands - so this cannot be reached by a user, only by an operator or a migration
--     that says what it is doing.
--
-- WHY DEFERRED
--
-- Both write paths are delete-and-reinsert inside one transaction: edit_expense_custom_split updates
-- the expense, deletes every split and inserts the new ones. An immediate trigger would fire on the
-- first delete and see a half-written expense. DEFERRABLE INITIALLY DEFERRED moves the check to
-- commit, when the transaction's intent is complete. A caller can still force the check early with
-- SET CONSTRAINTS, which is how the tests exercise both directions.
--
-- THE PREFLIGHT
--
-- CREATE CONSTRAINT TRIGGER does not scan the rows that already exist, so applying this before the
-- remediation would install a trap silently: the 16 mismatched rows would keep their bad data and
-- every edit to them would fail at commit. The migration therefore counts the mismatched expenses
-- first and refuses to apply if there are any, naming the migration that fixes them. A migration
-- that installs an invariant over data that violates it is not a migration, it is a trap with a
-- version number.
--
-- ORDERING, AND WHY THIS SHIPS AFTER THE REMEDIATION
--
-- 16 expenses in the dev copy did not satisfy this invariant before 20261212120000_remediate_split_sums
-- repaired them. With this trigger in place those rows could not be edited at all: every edit would
-- fail at commit. The remediation must be applied first, and it is.
--
-- The other half of the ordering is #35: the UI's percentage branch rounds each share independently,
-- so it still produces 3.33 + 3.33 + 3.33 against a 10.00 expense. Before this trigger that created a
-- cent of drift; after it, that path fails at commit with a constraint message. That is the invariant
-- doing its job, but it means the app's percentage path needs #35's allocator fix before users meet
-- this error. Flagged to LEAD in the PR.
--
-- WHAT IS NOT COVERED
--
-- A group's own currency changing while its expenses exist reinterprets them the same way an expense
-- currency change would. `groups.currency` has no such guard; it is out of this change's scope and is
-- written up rather than fixed here.

-- ─── 1 + 2. the split-sum invariant ──────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.assert_expense_splits_match_amount()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', pg_temp
AS $function$
DECLARE
  v_expense_id uuid;
  v_amount numeric(12,2);
  v_split_total numeric(12,2);
BEGIN
  -- The same function serves both tables: the split trigger knows the expense from the row, the
  -- expense trigger knows it from the row itself.
  IF TG_TABLE_NAME = 'expense_splits' THEN
    v_expense_id := COALESCE(NEW.expense_id, OLD.expense_id);
  ELSE
    v_expense_id := COALESCE(NEW.id, OLD.id);
  END IF;

  -- A deleted expense takes its splits with it (ON DELETE CASCADE). The split trigger still fires
  -- for each cascaded row and finds no parent, which is the expected end state, not a violation.
  SELECT e.amount INTO v_amount
  FROM public.expenses e
  WHERE e.id = v_expense_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(SUM(s.amount), 0) INTO v_split_total
  FROM public.expense_splits s
  WHERE s.expense_id = v_expense_id;

  IF v_split_total <> v_amount THEN
    RAISE EXCEPTION 'expense % splits sum to % but the expense amount is %',
      v_expense_id, v_split_total, v_amount
      USING ERRCODE = 'check_violation',
            HINT = 'RFC #1: the splits must sum to the expense amount exactly, with no tolerance.';
  END IF;

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.assert_expense_splits_match_amount() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.assert_expense_splits_match_amount() FROM anon;
REVOKE ALL ON FUNCTION public.assert_expense_splits_match_amount() FROM authenticated;

-- Refuse to install the invariant over data that already breaks it. Without this, applying this
-- migration to a database that still holds the 16 rows leaves them uneditable and says nothing.
DO $$
DECLARE
  v_mismatched bigint;
BEGIN
  SELECT count(*) INTO v_mismatched
  FROM (
    SELECT e.id
    FROM public.expenses e
    LEFT JOIN public.expense_splits s ON s.expense_id = e.id
    GROUP BY e.id, e.amount
    HAVING COALESCE(SUM(s.amount), 0) <> e.amount
  ) mismatched;

  IF v_mismatched > 0 THEN
    RAISE EXCEPTION 'refusing to install the split-sum invariant: % expense(s) already have splits that do not sum to their amount', v_mismatched
      USING HINT = 'Apply 20261212120000_remediate_split_sums first (PR #113). Installing the trigger over these rows would make every edit of them fail at commit.';
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_expense_splits_sum_matches_amount ON public.expense_splits;
CREATE CONSTRAINT TRIGGER trg_expense_splits_sum_matches_amount
  AFTER INSERT OR UPDATE OR DELETE ON public.expense_splits
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION public.assert_expense_splits_match_amount();

DROP TRIGGER IF EXISTS trg_expense_amount_matches_splits ON public.expenses;
CREATE CONSTRAINT TRIGGER trg_expense_amount_matches_splits
  AFTER INSERT OR UPDATE OF amount ON public.expenses
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION public.assert_expense_splits_match_amount();

-- ─── 3. the expense-currency guard ───────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.guard_expense_currency_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', pg_temp
AS $function$
BEGIN
  -- validate_expense_currency already forces an expense onto its group's currency on insert. Once the
  -- row exists, its amounts are stored in that currency and every split is denominated in it, so a
  -- change of currency is a change of what the numbers mean. Refuse rather than reinterpret, unless
  -- the transaction says explicitly that it is rewriting the amounts too.
  IF NEW.currency IS DISTINCT FROM OLD.currency
     AND COALESCE(current_setting('fairshare.allow_expense_currency_rewrite', true), 'off') <> 'on' THEN
    RAISE EXCEPTION 'expense % cannot change currency from % to %',
      OLD.id, OLD.currency, NEW.currency
      USING ERRCODE = 'check_violation',
            HINT = 'An expense''s amounts are stored in its currency; changing the currency would reinterpret every split.';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.guard_expense_currency_update() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_expense_currency_update() FROM anon;
REVOKE ALL ON FUNCTION public.guard_expense_currency_update() FROM authenticated;

DROP TRIGGER IF EXISTS trg_guard_expense_currency_update ON public.expenses;
CREATE TRIGGER trg_guard_expense_currency_update
  BEFORE UPDATE OF currency ON public.expenses
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_expense_currency_update();
