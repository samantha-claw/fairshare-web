-- [DB] #299 + #301: a stored amount's scale is tied to its currency's exponent, and the columns can
-- hold a three-decimal currency at all.
--
-- TWO DEFECTS, ONE RULE. #299 is the schema permitting a value it should refuse: `expenses.amount` is
-- numeric for every currency, so a JPY group stores `2000.50` and nothing objects. #301 is the schema
-- refusing a value it should accept: `numeric(12,2)` rounds BHD's third decimal away at storage, before
-- any CHECK can see it. A scale rule alone cannot fix the second, and a wider column alone cannot fix
-- the first, so they land together.
--
-- THE EXPONENT LIVES IN ONE PLACE. `public.currency_exponent(text)` returns 0 for the zero-decimal
-- currency the app offers (JPY), 3 for the three-decimal ones (BHD, JOD, KWD, OMR), 2 for the rest of
-- the allow list, and **NULL for anything else** - unknown codes fail closed, so a currency the app does
-- not offer cannot slip through with an assumed two decimals. The allow list stays where it is
-- (`currency_code_supported`, #396); this function reads it rather than repeating it, so the two cannot
-- disagree about which currencies exist.
--
-- WHY numeric(14,4) AND NOT (14,3). At scale 3 a BHD amount typed as `12.3456` is rounded to `12.346`
-- by the column before any rule can see it, so "four decimals are refused" would be untestable - the
-- value is already legal by the time it lands. At scale 4 the fourth decimal survives, the rule refuses
-- it, and precision 14 still leaves ten integer digits, exactly the range the old `numeric(12,2)` had.
--
-- THE RULE. `amount = trunc(amount, currency_exponent(currency))`: a stored amount may not carry digits
-- beyond its currency's exponent. On `expenses` and `settlements` that is a CHECK, because both carry
-- their own currency column (set by a BEFORE trigger, so it is correct by the time the CHECK runs). On
-- `expense_splits` there is no currency column - the currency belongs to the expense - so it is a BEFORE
-- trigger that resolves it through `expense_id`.
--
-- THE PREFLIGHT REFUSES RATHER THAN REPAIRS. If any existing row would violate the new rule, the
-- migration stops with the count in the error and changes nothing. On Dev today that count is zero:
-- 0 rows in a zero-decimal currency with a fraction, 0 rows anywhere with more than two decimals.

-- ── The exponent ─────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.currency_exponent(p_code text)
RETURNS integer
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE
    -- Fail closed: a code the app does not offer has no exponent, and the write rules below refuse it.
    WHEN NOT public.currency_code_supported(p_code) THEN NULL
    WHEN p_code = 'JPY' THEN 0
    WHEN p_code IN ('BHD', 'JOD', 'KWD', 'OMR') THEN 3
    ELSE 2
  END;
$function$;

COMMENT ON FUNCTION public.currency_exponent(text) IS
  '#299/#301: how many decimal places a currency has - 0 for JPY, 3 for BHD/JOD/KWD/OMR, 2 for the rest of the allow list, NULL for a code the app does not offer. The write rules on expenses, expense_splits and settlements read this, so the number lives once.';

REVOKE ALL ON FUNCTION public.currency_exponent(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.currency_exponent(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.currency_exponent(text) TO service_role;

-- ── Preflight: refuse to install over rows the new rule would refuse ─────────────────────────────
DO $$
DECLARE
  v_expenses bigint;
  v_splits   bigint;
  v_settles  bigint;
BEGIN
  SELECT count(*) INTO v_expenses
  FROM public.expenses e
  WHERE public.currency_exponent(e.currency) IS NULL
     OR e.amount <> trunc(e.amount, public.currency_exponent(e.currency));

  SELECT count(*) INTO v_splits
  FROM public.expense_splits s
  JOIN public.expenses e ON e.id = s.expense_id
  WHERE public.currency_exponent(e.currency) IS NULL
     OR s.amount <> trunc(s.amount, public.currency_exponent(e.currency));

  SELECT count(*) INTO v_settles
  FROM public.settlements st
  WHERE public.currency_exponent(st.currency) IS NULL
     OR st.amount <> trunc(st.amount, public.currency_exponent(st.currency));

  IF v_expenses + v_splits + v_settles > 0 THEN
    RAISE EXCEPTION
      'refusing to install the currency scale rule: % expense(s), % split(s) and % settlement(s) already hold an amount with more decimals than their currency allows',
      v_expenses, v_splits, v_settles
      USING HINT = 'Nothing has been changed. Those rows keep their stored amount until whoever owns the data decides what they should become; this migration does not round or rewrite anything.';
  END IF;
END $$;

-- ── The columns can hold a three-decimal currency ────────────────────────────────────────────────
-- PostgreSQL refuses to alter the type of a column named in a trigger's `UPDATE OF` list, and
-- `trg_expense_amount_matches_splits` names `amount`. It is dropped and recreated verbatim around the
-- ALTER rather than left out: the deferred sum check is the invariant that keeps a split total equal to
-- its expense, and losing it here would be a much larger change than the one this migration makes.
DROP TRIGGER trg_expense_amount_matches_splits ON public.expenses;

ALTER TABLE public.expenses          ALTER COLUMN amount TYPE numeric(14,4);
ALTER TABLE public.expense_splits    ALTER COLUMN amount TYPE numeric(14,4);
ALTER TABLE public.settlements       ALTER COLUMN amount TYPE numeric(14,4);
ALTER TABLE public.balances_archive  ALTER COLUMN amount TYPE numeric(14,4);

CREATE CONSTRAINT TRIGGER trg_expense_amount_matches_splits
  AFTER INSERT OR UPDATE OF amount ON public.expenses
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION assert_expense_splits_match_amount();

-- ── The rule, where the row carries its own currency ─────────────────────────────────────────────
ALTER TABLE public.expenses
  ADD CONSTRAINT expenses_amount_scale
  CHECK (public.currency_exponent(currency) IS NOT NULL
         AND amount = trunc(amount, public.currency_exponent(currency)));

ALTER TABLE public.settlements
  ADD CONSTRAINT settlements_amount_scale
  CHECK (public.currency_exponent(currency) IS NOT NULL
         AND amount = trunc(amount, public.currency_exponent(currency)));

-- ── The split-sum invariant has to widen with the columns ────────────────────────────────────────
-- `assert_expense_splits_match_amount()` keeps its two working values as numeric(12,2). Widening the
-- columns does not widen those: `SELECT e.amount INTO v_amount` and `SUM(s.amount)` both round to two
-- decimals before `v_split_total <> v_amount` runs, so at three decimals the invariant compares rounded
-- values and accepts a split total that is off by up to 0.005. That is the exact class of silent
-- rounding this migration exists to remove, so the function is restated here with the working types
-- widened to match. Nothing else in its body changes.
CREATE OR REPLACE FUNCTION public.assert_expense_splits_match_amount()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', pg_temp
AS $function$
DECLARE
  v_expense_id uuid;
  -- #299/#301: widened from numeric(12,2) so the comparison is made on the stored values rather than on
  -- values rounded to two decimals. A three-decimal currency would otherwise pass an off-by-0.003 total.
  v_amount numeric(14,4);
  v_split_total numeric(14,4);
BEGIN
  IF TG_TABLE_NAME = 'expense_splits' THEN
    v_expense_id := COALESCE(NEW.expense_id, OLD.expense_id);
  ELSE
    v_expense_id := COALESCE(NEW.id, OLD.id);
  END IF;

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

-- ── The rule, where the currency belongs to the expense ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.assert_split_amount_scale()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_currency text;
  v_exponent integer;
BEGIN
  SELECT e.currency INTO v_currency FROM public.expenses e WHERE e.id = new.expense_id;
  v_exponent := public.currency_exponent(v_currency);

  IF v_exponent IS NULL THEN
    RAISE EXCEPTION 'A split''s expense carries a currency this app does not offer (%)', coalesce(v_currency, 'null')
      USING ERRCODE = '23514';
  END IF;

  IF new.amount <> trunc(new.amount, v_exponent) THEN
    RAISE EXCEPTION 'A split of % % has more decimals than the currency allows (%)', new.amount, v_currency, v_exponent
      USING ERRCODE = '23514';
  END IF;

  RETURN new;
END;
$function$;

CREATE TRIGGER trg_assert_split_amount_scale
  BEFORE INSERT OR UPDATE OF amount, expense_id ON public.expense_splits
  FOR EACH ROW EXECUTE FUNCTION public.assert_split_amount_scale();

COMMENT ON CONSTRAINT expenses_amount_scale ON public.expenses IS
  '#299/#301: an amount may not carry more decimals than its currency has. JPY takes none, BHD/JOD/KWD/OMR take three, the rest take two, and a currency outside the allow list is refused rather than assumed.';

COMMENT ON CONSTRAINT settlements_amount_scale ON public.settlements IS
  '#299/#301: the same rule as expenses_amount_scale, on the settlement ledger.';

COMMENT ON FUNCTION public.assert_split_amount_scale() IS
  '#299/#301: expense_splits carries no currency of its own, so the rule reads the expense''s currency and refuses a split with more decimals than it allows.';
