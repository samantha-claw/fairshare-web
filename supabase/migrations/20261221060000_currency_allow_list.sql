-- [DB] #391 part 4: the database learns the currency allow-list the app already enforces.
--
-- THE HOLE THIS CLOSES. #394 pinned twenty currency codes in `lib/currencies.ts` and pointed the
-- picker and both write schemas at that list, so the app can no longer write a group in a currency
-- its own renderer may not be able to format. The database was not part of that: `groups.currency`,
-- `expenses.currency` and `settlements.currency` each carried only `^[A-Z]{3}$`, so anything writing
-- outside the app - an RPC, an import, a hand-run statement, a future integration - could still store
-- `ZZZ` or a real ISO code outside the twenty. That row then renders as the amount plus a code
-- instead of a symbol at best (#393), and took the route down before it (the #391 report).
--
-- WHY A FUNCTION AND NOT THREE INLINE ARRAYS. The list has to live in the database somewhere, and the
-- app already has a copy, so there are two copies and no way for either to read the other at runtime.
-- Writing it once here, in a function named for what it is, means the SQL suites and any future
-- constraint read the same list, and `tests/currency-allow-list-sql-parity.test.ts` is the one place
-- both languages are visible at once: it fails when the two lists stop agreeing, the same way
-- `tests/username-alphabet-sql-parity.test.ts` holds the #382 alphabet. That is the whole reason this
-- is a function rather than a repeated literal.
--
-- WHY ALL THREE COLUMNS, AND WHAT EACH ONE ACTUALLY GATES. `groups.currency` is the only column a
-- caller chooses: `validate_expense_currency()` overwrites `expenses.currency` with the group's on
-- insert, and `set_settlement_currency` does the same for settlements, so on those two tables the
-- value is derived and the group is where it comes from. The constraint on `groups` is therefore the
-- real gate; the other two are backstops that fire if a group ever holds a code outside the list (the
-- preflight below refuses to install over one) or if a write bypasses those triggers. A currency is
-- formatted wherever it is stored, so the same defect is worth the same rule on all three.
--
-- WHAT THIS DOES NOT DO. It rewrites nothing. There is no UPDATE, no backfill and no data migration
-- anywhere in this file: a stored code outside the twenty is left exactly as it is, and the preflight
-- below refuses to install the constraint over it rather than deleting or rewriting a row that may be
-- somebody's ledger. If that happens on a database, the count is in the error message and the decision
-- about those rows belongs to whoever owns the data, not to this migration.
--
-- MEASURED BEFORE WRITING, on Dev `clrkvpzkfjpkphscdidy` on 21 Dec: groups 13 rows (SDG 5, EGP 4,
-- USD 2, BHD 1, EUR 1), expenses 525 rows (EUR 334, USD 104, EGP 81, BHD 4, SDG 2), settlements 41
-- rows (EGP 27, EUR 7, SDG 7). Every code is inside the twenty, so the preflight count is zero on all
-- three. Production was not read, and no assumption is made that it looks the same.
--
-- APPLIED IN A TRANSACTION. The function comes before the preflight because the preflight reads the
-- list through it. Supabase and this repo's Migrations job both apply a migration inside one
-- transaction, so a preflight failure rolls the function back with everything else; run outside a
-- transaction it would be left behind, which changes no data and grants nothing beyond a boolean.
--
-- THE GRANTS, AND WHY THIS FUNCTION IS NOT LOCKED DOWN THE WAY #387'S IS. A CHECK constraint's
-- expression is evaluated as the role performing the write, so every role that can insert or update
-- these columns needs EXECUTE on the function. It reads no table, returns a boolean over a constant,
-- and is not a security definer, so there is nothing here to leak.

-- ── The list, in one place ────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.currency_code_supported(p_code text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT p_code IS NOT NULL AND p_code = ANY (ARRAY[
    'SDG','EGP','USD','EUR','GBP','SAR','AED','CAD','AUD','JPY',
    'INR','BRL','MXN','CHF','TRY','KWD','QAR','OMR','BHD','JOD']::text[]);
$function$;

COMMENT ON FUNCTION public.currency_code_supported(text) IS
  '#391 part 4: the currency codes a group, expense or settlement may store - the same twenty the app offers. lib/currencies.ts is the app copy; tests/currency-allow-list-sql-parity.test.ts fails when the two disagree. A code outside this list is still readable by lib/money.ts, which degrades to the code itself; this function only stops new ones being written.';

REVOKE ALL ON FUNCTION public.currency_code_supported(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.currency_code_supported(text) TO anon;
GRANT EXECUTE ON FUNCTION public.currency_code_supported(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.currency_code_supported(text) TO service_role;

-- ── Preflight: refuse to install over rows the constraint would refuse ─────────────────────────────
-- Uses the function above, so the list is written once in this file rather than repeated per table.
DO $$
DECLARE
  v_groups bigint;
  v_expenses bigint;
  v_settlements bigint;
BEGIN
  SELECT count(*) INTO v_groups FROM public.groups WHERE NOT public.currency_code_supported(currency);
  SELECT count(*) INTO v_expenses FROM public.expenses WHERE NOT public.currency_code_supported(currency);
  SELECT count(*) INTO v_settlements FROM public.settlements WHERE NOT public.currency_code_supported(currency);

  IF v_groups + v_expenses + v_settlements > 0 THEN
    RAISE EXCEPTION
      'refusing to install the currency allow-list: % group(s), % expense(s) and % settlement(s) already hold a currency outside the twenty',
      v_groups, v_expenses, v_settlements
      USING HINT = 'Nothing has been changed. Those rows keep their stored code until their owner decides what they should become; this migration does not rewrite historical currency codes.';
  END IF;
END $$;

-- ── The three constraints ─────────────────────────────────────────────────────────────────────────
-- Additive: the format rules (`^[A-Z]{3}$`) stay where they are and keep owning shape. These own which
-- codes are allowed, which is a different question.
ALTER TABLE public.groups
  ADD CONSTRAINT groups_currency_allow_list
  CHECK (public.currency_code_supported(currency));

ALTER TABLE public.expenses
  ADD CONSTRAINT expenses_currency_allow_list
  CHECK (public.currency_code_supported(currency));

ALTER TABLE public.settlements
  ADD CONSTRAINT settlements_currency_allow_list
  CHECK (public.currency_code_supported(currency));
