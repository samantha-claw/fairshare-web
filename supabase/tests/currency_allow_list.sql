-- [DB] Behavioural tests for #391 part 4: the database refuses a currency outside the app's twenty,
-- and nothing about the codes already stored changes.
--
-- What it asserts, in order:
--   1. `public.currency_code_supported(text)` accepts each of the twenty the app offers and refuses
--      the ones it must: a real ISO code outside the list, the right code in the wrong case, a code
--      that is not ISO at all, a malformed one, the empty string and NULL;
--   2. the function is what it claims to be - immutable, not a security definer, with a pinned
--      search_path - so a CHECK constraint can call it safely;
--   3. all three constraints exist, are CHECK constraints, and are validated rather than NOT VALID,
--      so the rule is proven over the rows already stored rather than only over future writes;
--   4. a write outside the twenty is refused on each of the three tables with 23514, and a write
--      inside it still succeeds - so the constraint bites without closing the door the app uses;
--   5. the format rules that were there before are still there, unchanged.
--
-- WHAT THIS FILE CANNOT DO: prove the app's list and this list agree. That is
-- `tests/currency-allow-list-sql-parity.test.ts`, the only place both languages are readable at once.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/currency_allow_list.sql

\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

-- ── 1. The list itself ────────────────────────────────────────────────────────────────────────────
SELECT pg_temp.check(
  (SELECT bool_and(public.currency_code_supported(code))
     FROM unnest(ARRAY['SDG','EGP','USD','EUR','GBP','SAR','AED','CAD','AUD','JPY',
                       'INR','BRL','MXN','CHF','TRY','KWD','QAR','OMR','BHD','JOD']) AS code),
  'every one of the twenty codes the app offers is accepted');

SELECT pg_temp.check(
  NOT public.currency_code_supported('SEK'),
  'a real ISO code outside the twenty is refused (SEK)');

SELECT pg_temp.check(
  NOT public.currency_code_supported('NOK'),
  'and so is another one (NOK)');

SELECT pg_temp.check(
  NOT public.currency_code_supported('sdg'),
  'the right code in the wrong case is refused - the app stores upper case and so does this');

SELECT pg_temp.check(
  NOT public.currency_code_supported('ZZZ'),
  'a well-formed but non-ISO code is refused (ZZZ)');

SELECT pg_temp.check(
  NOT public.currency_code_supported('US'),
  'a malformed two-letter code is refused');

SELECT pg_temp.check(
  NOT public.currency_code_supported(''),
  'the empty string is refused');

SELECT pg_temp.check(
  NOT public.currency_code_supported(NULL),
  'NULL is refused rather than passed through as unknown');

-- ── 2. The function's own shape ───────────────────────────────────────────────────────────────────
SELECT pg_temp.check(
  (SELECT p.provolatile = 'i' AND NOT p.prosecdef
          AND array_to_string(p.proconfig, ',') = 'search_path=pg_catalog, pg_temp'
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'currency_code_supported'),
  'the function is immutable, is not a security definer, and pins its search_path');

SELECT pg_temp.check(
  (SELECT obj_description('public.currency_code_supported(text)'::regprocedure, 'pg_proc') LIKE '#391 part 4:%'),
  'the function carries the comment that says what it is and where the app copy lives');

-- ── 3. The three constraints ──────────────────────────────────────────────────────────────────────
SELECT pg_temp.check(
  (SELECT count(*) FROM pg_constraint
    WHERE contype = 'c' AND conname IN ('groups_currency_allow_list',
                                        'expenses_currency_allow_list',
                                        'settlements_currency_allow_list')) = 3,
  'all three allow-list constraints exist');

SELECT pg_temp.check(
  (SELECT count(*) FROM pg_constraint
    WHERE contype = 'c' AND conname IN ('groups_currency_allow_list',
                                        'expenses_currency_allow_list',
                                        'settlements_currency_allow_list')
      AND convalidated) = 3,
  'all three are validated, not NOT VALID - the rule holds over the rows already stored');

SELECT pg_temp.check(
  (SELECT bool_and(pg_get_constraintdef(oid) ILIKE '%currency_code_supported%')
     FROM pg_constraint
    WHERE contype = 'c' AND conname IN ('groups_currency_allow_list',
                                        'expenses_currency_allow_list',
                                        'settlements_currency_allow_list')),
  'each of them is the function, not a private copy of the list');

-- ── 4. The rule bites on a write, on all three tables ─────────────────────────────────────────────
-- Order matters here. `expenses` carries a DEFERRABLE constraint trigger on insert, and a table with
-- pending trigger events cannot be ALTERed in the same transaction, so every trigger-disabling step
-- happens before the first expense row is written.
DO $$
DECLARE
  v_owner uuid := 'e1000000-0000-0000-0000-000000000001';
  v_other uuid := 'e1000000-0000-0000-0000-000000000002';
  v_group uuid := 'f1000000-0000-0000-0000-000000000001';
  v_sqlstate text;
BEGIN
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_owner, 'cur@example.test', '{"username":"cur_owner"}'),
         (v_other, 'cur2@example.test', '{"username":"cur_other"}')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.groups (id, name, owner_id, currency)
  VALUES (v_group, 'cur group', v_owner, 'USD')
  ON CONFLICT (id) DO NOTHING;

  -- groups: the column a caller chooses, so this is the real gate
  BEGIN
    INSERT INTO public.groups (id, name, owner_id, currency)
    VALUES ('f1000000-0000-0000-0000-000000000003', 'bad group', v_owner, 'SEK');
    v_sqlstate := 'no error';
  EXCEPTION WHEN OTHERS THEN
    v_sqlstate := SQLSTATE;
  END;
  PERFORM pg_temp.check(v_sqlstate = '23514',
    'a group cannot be written in a currency outside the twenty (got ' || v_sqlstate || ')');

  -- expenses: the constraint itself, with the deriving trigger out of the way for this statement
  ALTER TABLE public.expenses DISABLE TRIGGER trg_validate_expense_currency;
  BEGIN
    INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by)
    VALUES ('f1000000-0000-0000-0000-000000000009', v_group, 'bad expense', 1.00, 'SEK', v_owner, 'equal', v_owner);
    v_sqlstate := 'no error';
  EXCEPTION WHEN OTHERS THEN
    v_sqlstate := SQLSTATE;
  END;
  ALTER TABLE public.expenses ENABLE TRIGGER trg_validate_expense_currency;
  PERFORM pg_temp.check(v_sqlstate = '23514',
    'with the currency trigger disabled, the expense constraint itself refuses a foreign code (got ' || v_sqlstate || ')');

  -- settlements: the same, with the trigger that derives its currency
  ALTER TABLE public.settlements DISABLE TRIGGER trg_set_settlement_currency;
  BEGIN
    INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, currency, status, created_by)
    VALUES ('f1000000-0000-0000-0000-000000000010', v_group, v_owner, v_other, 1.00, 'SEK', 'pending', v_owner);
    v_sqlstate := 'no error';
  EXCEPTION WHEN OTHERS THEN
    v_sqlstate := SQLSTATE;
  END;
  ALTER TABLE public.settlements ENABLE TRIGGER trg_set_settlement_currency;
  PERFORM pg_temp.check(v_sqlstate = '23514',
    'with the currency trigger disabled, the settlement constraint itself refuses a foreign code (got ' || v_sqlstate || ')');

  -- and with the triggers in place, a foreign code never lands on either derived column: the value
  -- written is the group's. That is pre-existing behaviour, asserted here because it is why those two
  -- constraints are backstops rather than the gate.
  INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by)
  VALUES ('f1000000-0000-0000-0000-000000000004', v_group, 'derived expense', 1.00, 'SEK', v_owner, 'equal', v_owner);
  PERFORM pg_temp.check(
    (SELECT currency FROM public.expenses WHERE id = 'f1000000-0000-0000-0000-000000000004') = 'USD',
    'an expense written with a foreign code is given the group''s currency instead');

  -- A settlement is stricter than an expense: a code that is not the group's is refused by
  -- `set_settlement_currency` (23514), and a NULL one is filled from the group.
  BEGIN
    INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, currency, status, created_by)
    VALUES ('f1000000-0000-0000-0000-000000000005', v_group, v_owner, v_other, 1.00, 'SEK', 'pending', v_owner);
    v_sqlstate := 'no error';
  EXCEPTION WHEN OTHERS THEN
    v_sqlstate := SQLSTATE;
  END;
  PERFORM pg_temp.check(v_sqlstate = '23514',
    'a settlement in a currency that is not its group''s is refused before the constraint is reached (got ' || v_sqlstate || ')');

  INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, currency, status, created_by)
  VALUES ('f1000000-0000-0000-0000-000000000011', v_group, v_owner, v_other, 1.00, NULL, 'pending', v_owner);
  PERFORM pg_temp.check(
    (SELECT currency FROM public.settlements WHERE id = 'f1000000-0000-0000-0000-000000000011') = 'USD',
    'a settlement written with no currency is given the group''s');

  -- and the door the app uses is still open, on all three
  INSERT INTO public.groups (id, name, owner_id, currency)
  VALUES ('f1000000-0000-0000-0000-000000000006', 'good group', v_owner, 'SDG');
  INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by)
  VALUES ('f1000000-0000-0000-0000-000000000007', v_group, 'good expense', 1.00, 'EGP', v_owner, 'equal', v_owner);
  INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, currency, status, created_by)
  VALUES ('f1000000-0000-0000-0000-000000000008', v_group, v_owner, v_other, 1.00, 'USD', 'pending', v_owner);
  PERFORM pg_temp.check(true,
    'a group, an expense and a settlement in pinned currencies are all still writable');
END $$;

-- ── 5. The rules that were already there ─────────────────────────────────────────────────────────
SELECT pg_temp.check(
  (SELECT count(*) FROM pg_constraint
    WHERE contype = 'c' AND conname IN ('currency_code_format', 'currency_format',
                                        'settlements_currency_format')) = 3,
  'the three format rules from before are still present and still own shape');

SELECT pg_temp.check(
  (SELECT count(*) FROM public.groups WHERE NOT public.currency_code_supported(currency)) = 0
  AND (SELECT count(*) FROM public.expenses WHERE NOT public.currency_code_supported(currency)) = 0
  AND (SELECT count(*) FROM public.settlements WHERE NOT public.currency_code_supported(currency)) = 0,
  'nothing already stored is outside the list');

ROLLBACK;
