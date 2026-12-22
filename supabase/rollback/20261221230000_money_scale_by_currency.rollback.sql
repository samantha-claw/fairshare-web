-- Rollback for 20261221230000_money_scale_by_currency (#299, #301).
--
-- Drops the two CHECK constraints, the split trigger and the exponent function, and narrows the four
-- money columns back to numeric(12,2).
--
-- NARROWING IS LOSSY IF ANYTHING WAS WRITTEN WHILE THE RULE WAS IN FORCE - a BHD amount stored with
-- three decimals is rounded to two by the ALTER, silently. The guard below refuses that case instead:
-- it raises if any row currently carries more than two decimals, so a rollback cannot quietly lose
-- precision. If it does raise, the choice is to keep the rule or to accept the rounding explicitly.

DO $$
DECLARE
  v_wide bigint;
BEGIN
  SELECT count(*) INTO v_wide FROM (
    SELECT amount FROM public.expenses
    UNION ALL SELECT amount FROM public.expense_splits
    UNION ALL SELECT amount FROM public.settlements
    UNION ALL SELECT amount FROM public.balances_archive
  ) a
  WHERE a.amount <> trunc(a.amount, 2);

  IF v_wide > 0 THEN
    RAISE EXCEPTION
      'refusing to narrow the money columns: % row(s) carry more than two decimals and would be rounded silently',
      v_wide
      USING HINT = 'Rolling back this migration loses the third and fourth decimal on those rows. Decide what they should become before narrowing.';
  END IF;
END $$;

ALTER TABLE public.expenses DROP CONSTRAINT IF EXISTS expenses_amount_scale;
ALTER TABLE public.settlements DROP CONSTRAINT IF EXISTS settlements_amount_scale;

DROP TRIGGER IF EXISTS trg_assert_split_amount_scale ON public.expense_splits;
DROP FUNCTION IF EXISTS public.assert_split_amount_scale();

DROP TRIGGER IF EXISTS trg_expense_amount_matches_splits ON public.expenses;

ALTER TABLE public.expenses          ALTER COLUMN amount TYPE numeric(12,2);
ALTER TABLE public.expense_splits    ALTER COLUMN amount TYPE numeric(12,2);
ALTER TABLE public.settlements       ALTER COLUMN amount TYPE numeric(12,2);
ALTER TABLE public.balances_archive  ALTER COLUMN amount TYPE numeric(12,2);

CREATE CONSTRAINT TRIGGER trg_expense_amount_matches_splits
  AFTER INSERT OR UPDATE OF amount ON public.expenses
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION assert_expense_splits_match_amount();

DROP FUNCTION IF EXISTS public.currency_exponent(text);
