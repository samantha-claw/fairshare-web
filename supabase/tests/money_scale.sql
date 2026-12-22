-- [DB] Behavioural tests for #299 and #301: a stored amount's scale is tied to its currency.
--
-- #299 is the schema permitting a JPY group to store `2000.50`. #301 is `numeric(12,2)` rounding BHD's
-- third decimal away before any check could see it. `20261221230000_money_scale_by_currency` answers
-- both with one rule and a wider column, and this file is the matrix that proves it:
--
--   1. the exponent function covers every currency the app offers, and fails closed for anything else;
--   2. JPY refuses a fraction and accepts a whole amount;
--   3. BHD accepts three decimals and refuses a fourth;
--   4. a two-decimal currency refuses a third decimal;
--   5. the split path, which carries no currency of its own, applies the expense's rule;
--   6. the settlement path applies it too;
--   7. the migration's own preflight predicate is satisfied by the data in this chain.
--
-- Everything runs inside a transaction that rolls back.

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

-- The outcome of a statement, as 'ok' or its SQLSTATE.
CREATE FUNCTION pg_temp.try_sql(p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN 'ok';
EXCEPTION WHEN others THEN
  RETURN SQLSTATE;
END $$;

-- ── 1. The exponent function covers the allow list and fails closed ───────────────────────────────
SELECT pg_temp.check(
  (SELECT count(*) FROM (SELECT unnest(ARRAY['SDG','EGP','USD','EUR','GBP','SAR','AED','CAD','AUD','JPY',
                                             'INR','BRL','MXN','CHF','TRY','KWD','QAR','OMR','BHD','JOD']) c) x
    WHERE public.currency_code_supported(c) AND public.currency_exponent(c) IS NULL) = 0,
  'every currency the app offers resolves to an exponent');

SELECT pg_temp.check(public.currency_exponent('JPY') = 0,
  'JPY has no decimal places');
SELECT pg_temp.check(public.currency_exponent('BHD') = 3 AND public.currency_exponent('KWD') = 3
                     AND public.currency_exponent('OMR') = 3 AND public.currency_exponent('JOD') = 3,
  'the three-decimal currencies say three');
SELECT pg_temp.check(public.currency_exponent('USD') = 2 AND public.currency_exponent('EGP') = 2,
  'a two-decimal currency says two');
SELECT pg_temp.check(public.currency_exponent('XXX') IS NULL,
  'a code the app does not offer has no exponent, so it fails closed rather than defaulting to two');
SELECT pg_temp.check(public.currency_exponent(NULL) IS NULL,
  'and null has none either');

-- ── Fixtures ─────────────────────────────────────────────────────────────────────────────────────
INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ('f1000000-0000-4000-8000-000000000001', 'scale_a@example.test', '{"username":"scale_a"}'::jsonb),
       ('f1000000-0000-4000-8000-000000000002', 'scale_b@example.test', '{"username":"scale_b"}'::jsonb)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ('f1000000-0000-4000-8000-0000000000a1', 'Scale JPY', 'f1000000-0000-4000-8000-000000000001', 'JPY'),
       ('f1000000-0000-4000-8000-0000000000a2', 'Scale BHD', 'f1000000-0000-4000-8000-000000000001', 'BHD'),
       ('f1000000-0000-4000-8000-0000000000a3', 'Scale USD', 'f1000000-0000-4000-8000-000000000001', 'USD')
ON CONFLICT (id) DO NOTHING;

-- ── 2. JPY: a fraction is refused, a whole amount is not ─────────────────────────────────────────
SELECT pg_temp.check(
  pg_temp.try_sql($q$INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
    VALUES ('f1000000-0000-4000-8000-0000000000b1','f1000000-0000-4000-8000-0000000000a1','Yen',2000.50,'JPY',
            'f1000000-0000-4000-8000-000000000001','equal','f1000000-0000-4000-8000-000000000001',current_date)$q$) = '23514',
  '#299: a JPY expense of 2000.50 is refused by the scale rule');

SELECT pg_temp.check(
  pg_temp.try_sql($q$INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
    VALUES ('f1000000-0000-4000-8000-0000000000b2','f1000000-0000-4000-8000-0000000000a1','Yen whole',2000,'JPY',
            'f1000000-0000-4000-8000-000000000001','equal','f1000000-0000-4000-8000-000000000001',current_date)$q$) = 'ok',
  'and a whole JPY amount is accepted');

-- ── 3. BHD: three decimals yes, four no ──────────────────────────────────────────────────────────
SELECT pg_temp.check(
  pg_temp.try_sql($q$INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
    VALUES ('f1000000-0000-4000-8000-0000000000b3','f1000000-0000-4000-8000-0000000000a2','Dinar',12.345,'BHD',
            'f1000000-0000-4000-8000-000000000001','equal','f1000000-0000-4000-8000-000000000001',current_date)$q$) = 'ok',
  '#301: a BHD expense of 12.345 is accepted, which the old numeric(12,2) column could not have stored');

SELECT pg_temp.check(
  pg_temp.try_sql($q$INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
    VALUES ('f1000000-0000-4000-8000-0000000000b4','f1000000-0000-4000-8000-0000000000a2','Dinar 4dp',12.3456,'BHD',
            'f1000000-0000-4000-8000-000000000001','equal','f1000000-0000-4000-8000-000000000001',current_date)$q$) = '23514',
  'and a fourth decimal is refused rather than rounded away');

-- ── 4. A two-decimal currency refuses a third decimal ────────────────────────────────────────────
SELECT pg_temp.check(
  pg_temp.try_sql($q$INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
    VALUES ('f1000000-0000-4000-8000-0000000000b5','f1000000-0000-4000-8000-0000000000a3','Dollars',12.345,'USD',
            'f1000000-0000-4000-8000-000000000001','equal','f1000000-0000-4000-8000-000000000001',current_date)$q$) = '23514',
  'a USD expense with three decimals is refused');

-- ── 5. The split path reads the expense's currency ───────────────────────────────────────────────
SELECT pg_temp.check(
  pg_temp.try_sql($q$INSERT INTO public.expense_splits (expense_id, user_id, amount)
    VALUES ('f1000000-0000-4000-8000-0000000000b2','f1000000-0000-4000-8000-000000000002',10.50)$q$) = '23514',
  'a split with cents inside a JPY expense is refused, though the split row carries no currency');

SELECT pg_temp.check(
  pg_temp.try_sql($q$INSERT INTO public.expense_splits (expense_id, user_id, amount)
    VALUES ('f1000000-0000-4000-8000-0000000000b2','f1000000-0000-4000-8000-000000000002',2000)$q$) = 'ok',
  'and a whole split inside a JPY expense is accepted');

-- The BHD expense needs a split total that matches it, because section 8 makes the deferred sum check
-- immediate and every earlier row in this transaction is re-checked at that moment.
SELECT pg_temp.check(
  pg_temp.try_sql($q$INSERT INTO public.expense_splits (expense_id, user_id, amount)
    VALUES ('f1000000-0000-4000-8000-0000000000b3','f1000000-0000-4000-8000-000000000001',6.172),
           ('f1000000-0000-4000-8000-0000000000b3','f1000000-0000-4000-8000-000000000002',6.173)$q$) = 'ok',
  'and the BHD expense carries splits summing to its three-decimal amount');

-- ── 6. The settlement path ───────────────────────────────────────────────────────────────────────
SELECT pg_temp.check(
  pg_temp.try_sql($q$INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, status, created_by, settled_at)
    VALUES ('f1000000-0000-4000-8000-0000000000c1','f1000000-0000-4000-8000-0000000000a1',
            'f1000000-0000-4000-8000-000000000002','f1000000-0000-4000-8000-000000000001',5.25,'pending',
            'f1000000-0000-4000-8000-000000000002',now())$q$) = '23514',
  'a JPY settlement with cents is refused');

SELECT pg_temp.check(
  pg_temp.try_sql($q$INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, status, created_by, settled_at)
    VALUES ('f1000000-0000-4000-8000-0000000000c2','f1000000-0000-4000-8000-0000000000a2',
            'f1000000-0000-4000-8000-000000000002','f1000000-0000-4000-8000-000000000001',1.234,'pending',
            'f1000000-0000-4000-8000-000000000002',now())$q$) = 'ok',
  'and a BHD settlement with three decimals is accepted');

-- ── 7. The migration's preflight predicate is satisfied by this chain ────────────────────────────
SELECT pg_temp.check(
  (SELECT count(*) FROM public.expenses e
    WHERE public.currency_exponent(e.currency) IS NULL
       OR e.amount <> trunc(e.amount, public.currency_exponent(e.currency))) = 0,
  'no expense in this chain would have been refused by the preflight');

SELECT pg_temp.check(
  (SELECT count(*) FROM public.settlements s
    WHERE public.currency_exponent(s.currency) IS NULL
       OR s.amount <> trunc(s.amount, public.currency_exponent(s.currency))) = 0,
  'nor any settlement');

-- ── 8. The split-sum invariant itself is exact at three decimals ────────────────────────────────
-- [API]'s finding on this PR: the invariant's working values were numeric(12,2), so a BHD split total
-- off by 0.003 passed because both sides were rounded to two decimals before being compared.
--
-- The check is a DEFERRABLE INITIALLY DEFERRED constraint trigger, which is why these cases are written
-- as "insert the pair, then force the check": that is the only way to observe it inside a file that
-- rolls back at the end. An exact total passes the forced check; a total off by 0.003 or 0.001 raises.

-- 8a. exact: 0.615 + 0.616 = 1.231
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
VALUES ('f1000000-0000-4000-8000-0000000000d1','f1000000-0000-4000-8000-0000000000a2','Exact',1.231,'BHD',
        'f1000000-0000-4000-8000-000000000001','exact','f1000000-0000-4000-8000-000000000001',current_date);
INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ('f1000000-0000-4000-8000-0000000000d1','f1000000-0000-4000-8000-000000000001',0.615),
       ('f1000000-0000-4000-8000-0000000000d1','f1000000-0000-4000-8000-000000000002',0.616);
SET CONSTRAINTS ALL IMMEDIATE;
SELECT pg_temp.check(true, 'a BHD split total that sums exactly passes the forced check');
SET CONSTRAINTS ALL DEFERRED;

-- 8b. off by 0.003: 0.617 + 0.617 = 1.234 against 1.231
DO $$
DECLARE
  v_state text;
BEGIN
  INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
  VALUES ('f1000000-0000-4000-8000-0000000000d2','f1000000-0000-4000-8000-0000000000a2','Off by 3',1.231,'BHD',
          'f1000000-0000-4000-8000-000000000001','exact','f1000000-0000-4000-8000-000000000001',current_date);
  INSERT INTO public.expense_splits (expense_id, user_id, amount)
  VALUES ('f1000000-0000-4000-8000-0000000000d2','f1000000-0000-4000-8000-000000000001',0.617),
         ('f1000000-0000-4000-8000-0000000000d2','f1000000-0000-4000-8000-000000000002',0.617);
  SET CONSTRAINTS ALL IMMEDIATE;
  v_state := 'accepted';
EXCEPTION WHEN others THEN
  v_state := SQLSTATE;
END $$;
SELECT pg_temp.check(
  (SELECT count(*) FROM public.expenses WHERE id='f1000000-0000-4000-8000-0000000000d2') = 0,
  'a BHD split total off by 0.003 is refused, not rounded into agreement');
SET CONSTRAINTS ALL DEFERRED;

-- 8c. off by 0.001: 0.616 + 0.616 = 1.232 against 1.231
DO $$
BEGIN
  INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
  VALUES ('f1000000-0000-4000-8000-0000000000d3','f1000000-0000-4000-8000-0000000000a2','Off by 1',1.231,'BHD',
          'f1000000-0000-4000-8000-000000000001','exact','f1000000-0000-4000-8000-000000000001',current_date);
  INSERT INTO public.expense_splits (expense_id, user_id, amount)
  VALUES ('f1000000-0000-4000-8000-0000000000d3','f1000000-0000-4000-8000-000000000001',0.616),
         ('f1000000-0000-4000-8000-0000000000d3','f1000000-0000-4000-8000-000000000002',0.616);
  SET CONSTRAINTS ALL IMMEDIATE;
EXCEPTION WHEN others THEN
  NULL;
END $$;
SELECT pg_temp.check(
  (SELECT count(*) FROM public.expenses WHERE id='f1000000-0000-4000-8000-0000000000d3') = 0,
  'and one off by 0.001 is refused too');
SET CONSTRAINTS ALL DEFERRED;

ROLLBACK;
