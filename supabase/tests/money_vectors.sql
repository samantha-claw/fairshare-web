-- GENERATED FILE - do not edit by hand.
-- Source: tests/fixtures/money-vectors.json
-- Regenerate: node scripts/gen-money-vectors.mjs
--
-- [API] #35 / RFC #1: the write path must store exactly the golden vectors' splits.
-- tests/money-vectors.test.ts proves lib/money.ts produces these numbers; this file proves
-- the RPC persists them unchanged, so the allocator and the database cannot disagree about
-- a cent. Cases marked dbCase:false in the fixture are not here: a negative total and a zero
-- total are refused by the RPC's positive-amount rule, and a three-decimal currency cannot
-- be stored exactly in numeric(12,2), which is RFC #1's storage decision rather than an
-- allocator question.

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE t_users (k text PRIMARY KEY, v uuid NOT NULL);
INSERT INTO t_users (k, v) VALUES
  ('u1', 'b3000000-0000-4000-8000-000000000001'),
  ('u2', 'b3000000-0000-4000-8000-000000000002'),
  ('u3', 'b3000000-0000-4000-8000-000000000003'),
  ('u4', 'b3000000-0000-4000-8000-000000000004'),
  ('u5', 'b3000000-0000-4000-8000-000000000005'),
  ('u6', 'b3000000-0000-4000-8000-000000000006'),
  ('u7', 'b3000000-0000-4000-8000-000000000007');

-- handle_new_user() creates the profile row from this insert.
INSERT INTO auth.users (id, email, raw_user_meta_data)
SELECT v, 'mv_' || k || '@example.test', jsonb_build_object('username', 'mv_' || k)
FROM t_users;

-- group for USD
INSERT INTO public.groups (id, name, owner_id, currency, invite_token)
VALUES ('b3000000-0000-4000-8000-00000000a001', 'Money vectors USD', (SELECT v FROM t_users WHERE k = 'u1'), 'USD', gen_random_uuid());
INSERT INTO public.group_members (group_id, user_id, role)
SELECT
  'b3000000-0000-4000-8000-00000000a001',
  v,
  CASE WHEN k = 'u1' THEN 'owner'::group_role ELSE 'member'::group_role END
FROM t_users;

-- group for JPY
INSERT INTO public.groups (id, name, owner_id, currency, invite_token)
VALUES ('b3000000-0000-4000-8000-00000000a002', 'Money vectors JPY', (SELECT v FROM t_users WHERE k = 'u1'), 'JPY', gen_random_uuid());
INSERT INTO public.group_members (group_id, user_id, role)
SELECT
  'b3000000-0000-4000-8000-00000000a002',
  v,
  CASE WHEN k = 'u1' THEN 'owner'::group_role ELSE 'member'::group_role END
FROM t_users;

-- case: equal-10.00-across-3 (USD, 1000 minor units)
DO $$
DECLARE
  v_group uuid := 'b3000000-0000-4000-8000-00000000a001';
  v_payer uuid := (SELECT v FROM t_users WHERE k = 'u1');
  v_expense uuid;
  v_stored numeric;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_payer, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  v_expense := public.add_expense_custom_split(
    v_group,
    '[VEC] equal-10.00-across-3',
    10.00,
    jsonb_build_array(
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u1'), 'amount', 3.34),
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u2'), 'amount', 3.33),
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u3'), 'amount', 3.33)
    ),
    'equal',
    v_payer,
    'other'
  );
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);

  -- every stored split is the vector's amount, and they sum to the vector's total
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u1');
  IF v_stored IS DISTINCT FROM 3.34::numeric THEN
    RAISE EXCEPTION 'FAILED: equal-10.00-across-3 stored % for u1, expected 3.34', v_stored;
  END IF;
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u2');
  IF v_stored IS DISTINCT FROM 3.33::numeric THEN
    RAISE EXCEPTION 'FAILED: equal-10.00-across-3 stored % for u2, expected 3.33', v_stored;
  END IF;
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u3');
  IF v_stored IS DISTINCT FROM 3.33::numeric THEN
    RAISE EXCEPTION 'FAILED: equal-10.00-across-3 stored % for u3, expected 3.33', v_stored;
  END IF;
  SELECT SUM(amount) INTO v_stored FROM public.expense_splits WHERE expense_id = v_expense;
  IF v_stored IS DISTINCT FROM 10.00::numeric THEN
    RAISE EXCEPTION 'FAILED: equal-10.00-across-3 splits sum to %, expected 10.00', v_stored;
  END IF;
END $$;

-- case: equal-100.00-across-7 (USD, 10000 minor units)
DO $$
DECLARE
  v_group uuid := 'b3000000-0000-4000-8000-00000000a001';
  v_payer uuid := (SELECT v FROM t_users WHERE k = 'u1');
  v_expense uuid;
  v_stored numeric;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_payer, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  v_expense := public.add_expense_custom_split(
    v_group,
    '[VEC] equal-100.00-across-7',
    100.00,
    jsonb_build_array(
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u1'), 'amount', 14.29),
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u2'), 'amount', 14.29),
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u3'), 'amount', 14.29),
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u4'), 'amount', 14.29),
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u5'), 'amount', 14.28),
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u6'), 'amount', 14.28),
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u7'), 'amount', 14.28)
    ),
    'equal',
    v_payer,
    'other'
  );
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);

  -- every stored split is the vector's amount, and they sum to the vector's total
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u1');
  IF v_stored IS DISTINCT FROM 14.29::numeric THEN
    RAISE EXCEPTION 'FAILED: equal-100.00-across-7 stored % for u1, expected 14.29', v_stored;
  END IF;
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u2');
  IF v_stored IS DISTINCT FROM 14.29::numeric THEN
    RAISE EXCEPTION 'FAILED: equal-100.00-across-7 stored % for u2, expected 14.29', v_stored;
  END IF;
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u3');
  IF v_stored IS DISTINCT FROM 14.29::numeric THEN
    RAISE EXCEPTION 'FAILED: equal-100.00-across-7 stored % for u3, expected 14.29', v_stored;
  END IF;
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u4');
  IF v_stored IS DISTINCT FROM 14.29::numeric THEN
    RAISE EXCEPTION 'FAILED: equal-100.00-across-7 stored % for u4, expected 14.29', v_stored;
  END IF;
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u5');
  IF v_stored IS DISTINCT FROM 14.28::numeric THEN
    RAISE EXCEPTION 'FAILED: equal-100.00-across-7 stored % for u5, expected 14.28', v_stored;
  END IF;
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u6');
  IF v_stored IS DISTINCT FROM 14.28::numeric THEN
    RAISE EXCEPTION 'FAILED: equal-100.00-across-7 stored % for u6, expected 14.28', v_stored;
  END IF;
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u7');
  IF v_stored IS DISTINCT FROM 14.28::numeric THEN
    RAISE EXCEPTION 'FAILED: equal-100.00-across-7 stored % for u7, expected 14.28', v_stored;
  END IF;
  SELECT SUM(amount) INTO v_stored FROM public.expense_splits WHERE expense_id = v_expense;
  IF v_stored IS DISTINCT FROM 100.00::numeric THEN
    RAISE EXCEPTION 'FAILED: equal-100.00-across-7 splits sum to %, expected 100.00', v_stored;
  END IF;
END $$;

-- case: one-cent-across-3 (USD, 1 minor units)
DO $$
DECLARE
  v_group uuid := 'b3000000-0000-4000-8000-00000000a001';
  v_payer uuid := (SELECT v FROM t_users WHERE k = 'u1');
  v_expense uuid;
  v_stored numeric;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_payer, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  v_expense := public.add_expense_custom_split(
    v_group,
    '[VEC] one-cent-across-3',
    0.01,
    jsonb_build_array(
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u1'), 'amount', 0.01),
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u2'), 'amount', 0.00),
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u3'), 'amount', 0.00)
    ),
    'equal',
    v_payer,
    'other'
  );
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);

  -- every stored split is the vector's amount, and they sum to the vector's total
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u1');
  IF v_stored IS DISTINCT FROM 0.01::numeric THEN
    RAISE EXCEPTION 'FAILED: one-cent-across-3 stored % for u1, expected 0.01', v_stored;
  END IF;
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u2');
  IF v_stored IS DISTINCT FROM 0.00::numeric THEN
    RAISE EXCEPTION 'FAILED: one-cent-across-3 stored % for u2, expected 0.00', v_stored;
  END IF;
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u3');
  IF v_stored IS DISTINCT FROM 0.00::numeric THEN
    RAISE EXCEPTION 'FAILED: one-cent-across-3 stored % for u3, expected 0.00', v_stored;
  END IF;
  SELECT SUM(amount) INTO v_stored FROM public.expense_splits WHERE expense_id = v_expense;
  IF v_stored IS DISTINCT FROM 0.01::numeric THEN
    RAISE EXCEPTION 'FAILED: one-cent-across-3 splits sum to %, expected 0.01', v_stored;
  END IF;
END $$;

-- case: tie-goes-to-the-lower-id (USD, 1 minor units)
DO $$
DECLARE
  v_group uuid := 'b3000000-0000-4000-8000-00000000a001';
  v_payer uuid := (SELECT v FROM t_users WHERE k = 'u2');
  v_expense uuid;
  v_stored numeric;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_payer, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  v_expense := public.add_expense_custom_split(
    v_group,
    '[VEC] tie-goes-to-the-lower-id',
    0.01,
    jsonb_build_array(
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u2'), 'amount', 0.00),
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u1'), 'amount', 0.01)
    ),
    'equal',
    v_payer,
    'other'
  );
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);

  -- every stored split is the vector's amount, and they sum to the vector's total
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u2');
  IF v_stored IS DISTINCT FROM 0.00::numeric THEN
    RAISE EXCEPTION 'FAILED: tie-goes-to-the-lower-id stored % for u2, expected 0.00', v_stored;
  END IF;
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u1');
  IF v_stored IS DISTINCT FROM 0.01::numeric THEN
    RAISE EXCEPTION 'FAILED: tie-goes-to-the-lower-id stored % for u1, expected 0.01', v_stored;
  END IF;
  SELECT SUM(amount) INTO v_stored FROM public.expense_splits WHERE expense_id = v_expense;
  IF v_stored IS DISTINCT FROM 0.01::numeric THEN
    RAISE EXCEPTION 'FAILED: tie-goes-to-the-lower-id splits sum to %, expected 0.01', v_stored;
  END IF;
END $$;

-- case: shares-1-2-of-100.00 (USD, 10000 minor units)
DO $$
DECLARE
  v_group uuid := 'b3000000-0000-4000-8000-00000000a001';
  v_payer uuid := (SELECT v FROM t_users WHERE k = 'u1');
  v_expense uuid;
  v_stored numeric;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_payer, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  v_expense := public.add_expense_custom_split(
    v_group,
    '[VEC] shares-1-2-of-100.00',
    100.00,
    jsonb_build_array(
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u1'), 'amount', 33.33),
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u2'), 'amount', 66.67)
    ),
    'shares',
    v_payer,
    'other'
  );
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);

  -- every stored split is the vector's amount, and they sum to the vector's total
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u1');
  IF v_stored IS DISTINCT FROM 33.33::numeric THEN
    RAISE EXCEPTION 'FAILED: shares-1-2-of-100.00 stored % for u1, expected 33.33', v_stored;
  END IF;
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u2');
  IF v_stored IS DISTINCT FROM 66.67::numeric THEN
    RAISE EXCEPTION 'FAILED: shares-1-2-of-100.00 stored % for u2, expected 66.67', v_stored;
  END IF;
  SELECT SUM(amount) INTO v_stored FROM public.expense_splits WHERE expense_id = v_expense;
  IF v_stored IS DISTINCT FROM 100.00::numeric THEN
    RAISE EXCEPTION 'FAILED: shares-1-2-of-100.00 splits sum to %, expected 100.00', v_stored;
  END IF;
END $$;

-- case: shares-2-1-1-of-10.00 (USD, 1000 minor units)
DO $$
DECLARE
  v_group uuid := 'b3000000-0000-4000-8000-00000000a001';
  v_payer uuid := (SELECT v FROM t_users WHERE k = 'u1');
  v_expense uuid;
  v_stored numeric;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_payer, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  v_expense := public.add_expense_custom_split(
    v_group,
    '[VEC] shares-2-1-1-of-10.00',
    10.00,
    jsonb_build_array(
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u1'), 'amount', 5.00),
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u2'), 'amount', 2.50),
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u3'), 'amount', 2.50)
    ),
    'shares',
    v_payer,
    'other'
  );
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);

  -- every stored split is the vector's amount, and they sum to the vector's total
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u1');
  IF v_stored IS DISTINCT FROM 5.00::numeric THEN
    RAISE EXCEPTION 'FAILED: shares-2-1-1-of-10.00 stored % for u1, expected 5.00', v_stored;
  END IF;
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u2');
  IF v_stored IS DISTINCT FROM 2.50::numeric THEN
    RAISE EXCEPTION 'FAILED: shares-2-1-1-of-10.00 stored % for u2, expected 2.50', v_stored;
  END IF;
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u3');
  IF v_stored IS DISTINCT FROM 2.50::numeric THEN
    RAISE EXCEPTION 'FAILED: shares-2-1-1-of-10.00 stored % for u3, expected 2.50', v_stored;
  END IF;
  SELECT SUM(amount) INTO v_stored FROM public.expense_splits WHERE expense_id = v_expense;
  IF v_stored IS DISTINCT FROM 10.00::numeric THEN
    RAISE EXCEPTION 'FAILED: shares-2-1-1-of-10.00 splits sum to %, expected 10.00', v_stored;
  END IF;
END $$;

-- case: percentage-33.33-33.33-33.34-of-1.00 (USD, 100 minor units)
DO $$
DECLARE
  v_group uuid := 'b3000000-0000-4000-8000-00000000a001';
  v_payer uuid := (SELECT v FROM t_users WHERE k = 'u1');
  v_expense uuid;
  v_stored numeric;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_payer, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  v_expense := public.add_expense_custom_split(
    v_group,
    '[VEC] percentage-33.33-33.33-33.34-of-1.00',
    1.00,
    jsonb_build_array(
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u1'), 'amount', 0.33),
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u2'), 'amount', 0.33),
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u3'), 'amount', 0.34)
    ),
    'percentage',
    v_payer,
    'other'
  );
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);

  -- every stored split is the vector's amount, and they sum to the vector's total
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u1');
  IF v_stored IS DISTINCT FROM 0.33::numeric THEN
    RAISE EXCEPTION 'FAILED: percentage-33.33-33.33-33.34-of-1.00 stored % for u1, expected 0.33', v_stored;
  END IF;
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u2');
  IF v_stored IS DISTINCT FROM 0.33::numeric THEN
    RAISE EXCEPTION 'FAILED: percentage-33.33-33.33-33.34-of-1.00 stored % for u2, expected 0.33', v_stored;
  END IF;
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u3');
  IF v_stored IS DISTINCT FROM 0.34::numeric THEN
    RAISE EXCEPTION 'FAILED: percentage-33.33-33.33-33.34-of-1.00 stored % for u3, expected 0.34', v_stored;
  END IF;
  SELECT SUM(amount) INTO v_stored FROM public.expense_splits WHERE expense_id = v_expense;
  IF v_stored IS DISTINCT FROM 1.00::numeric THEN
    RAISE EXCEPTION 'FAILED: percentage-33.33-33.33-33.34-of-1.00 splits sum to %, expected 1.00', v_stored;
  END IF;
END $$;

-- case: percentage-50-50-of-10.01 (USD, 1001 minor units)
DO $$
DECLARE
  v_group uuid := 'b3000000-0000-4000-8000-00000000a001';
  v_payer uuid := (SELECT v FROM t_users WHERE k = 'u1');
  v_expense uuid;
  v_stored numeric;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_payer, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  v_expense := public.add_expense_custom_split(
    v_group,
    '[VEC] percentage-50-50-of-10.01',
    10.01,
    jsonb_build_array(
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u1'), 'amount', 5.01),
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u2'), 'amount', 5.00)
    ),
    'percentage',
    v_payer,
    'other'
  );
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);

  -- every stored split is the vector's amount, and they sum to the vector's total
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u1');
  IF v_stored IS DISTINCT FROM 5.01::numeric THEN
    RAISE EXCEPTION 'FAILED: percentage-50-50-of-10.01 stored % for u1, expected 5.01', v_stored;
  END IF;
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u2');
  IF v_stored IS DISTINCT FROM 5.00::numeric THEN
    RAISE EXCEPTION 'FAILED: percentage-50-50-of-10.01 stored % for u2, expected 5.00', v_stored;
  END IF;
  SELECT SUM(amount) INTO v_stored FROM public.expense_splits WHERE expense_id = v_expense;
  IF v_stored IS DISTINCT FROM 10.01::numeric THEN
    RAISE EXCEPTION 'FAILED: percentage-50-50-of-10.01 splits sum to %, expected 10.01', v_stored;
  END IF;
END $$;

-- case: zero-weight-participant-keeps-nothing (USD, 11 minor units)
DO $$
DECLARE
  v_group uuid := 'b3000000-0000-4000-8000-00000000a001';
  v_payer uuid := (SELECT v FROM t_users WHERE k = 'u1');
  v_expense uuid;
  v_stored numeric;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_payer, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  v_expense := public.add_expense_custom_split(
    v_group,
    '[VEC] zero-weight-participant-keeps-nothing',
    0.11,
    jsonb_build_array(
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u1'), 'amount', 0.06),
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u2'), 'amount', 0.05),
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u3'), 'amount', 0.00)
    ),
    'equal',
    v_payer,
    'other'
  );
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);

  -- every stored split is the vector's amount, and they sum to the vector's total
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u1');
  IF v_stored IS DISTINCT FROM 0.06::numeric THEN
    RAISE EXCEPTION 'FAILED: zero-weight-participant-keeps-nothing stored % for u1, expected 0.06', v_stored;
  END IF;
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u2');
  IF v_stored IS DISTINCT FROM 0.05::numeric THEN
    RAISE EXCEPTION 'FAILED: zero-weight-participant-keeps-nothing stored % for u2, expected 0.05', v_stored;
  END IF;
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u3');
  IF v_stored IS DISTINCT FROM 0.00::numeric THEN
    RAISE EXCEPTION 'FAILED: zero-weight-participant-keeps-nothing stored % for u3, expected 0.00', v_stored;
  END IF;
  SELECT SUM(amount) INTO v_stored FROM public.expense_splits WHERE expense_id = v_expense;
  IF v_stored IS DISTINCT FROM 0.11::numeric THEN
    RAISE EXCEPTION 'FAILED: zero-weight-participant-keeps-nothing splits sum to %, expected 0.11', v_stored;
  END IF;
END $$;

-- case: single-participant-takes-all (USD, 999 minor units)
DO $$
DECLARE
  v_group uuid := 'b3000000-0000-4000-8000-00000000a001';
  v_payer uuid := (SELECT v FROM t_users WHERE k = 'u1');
  v_expense uuid;
  v_stored numeric;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_payer, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  v_expense := public.add_expense_custom_split(
    v_group,
    '[VEC] single-participant-takes-all',
    9.99,
    jsonb_build_array(
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u1'), 'amount', 9.99)
    ),
    'equal',
    v_payer,
    'other'
  );
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);

  -- every stored split is the vector's amount, and they sum to the vector's total
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u1');
  IF v_stored IS DISTINCT FROM 9.99::numeric THEN
    RAISE EXCEPTION 'FAILED: single-participant-takes-all stored % for u1, expected 9.99', v_stored;
  END IF;
  SELECT SUM(amount) INTO v_stored FROM public.expense_splits WHERE expense_id = v_expense;
  IF v_stored IS DISTINCT FROM 9.99::numeric THEN
    RAISE EXCEPTION 'FAILED: single-participant-takes-all splits sum to %, expected 9.99', v_stored;
  END IF;
END $$;

-- case: jpy-no-decimals (JPY, 1235 minor units)
DO $$
DECLARE
  v_group uuid := 'b3000000-0000-4000-8000-00000000a002';
  v_payer uuid := (SELECT v FROM t_users WHERE k = 'u1');
  v_expense uuid;
  v_stored numeric;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_payer, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  v_expense := public.add_expense_custom_split(
    v_group,
    '[VEC] jpy-no-decimals',
    1235,
    jsonb_build_array(
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u1'), 'amount', 618),
      jsonb_build_object('user_id', (SELECT v FROM t_users WHERE k = 'u2'), 'amount', 617)
    ),
    'equal',
    v_payer,
    'other'
  );
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);

  -- every stored split is the vector's amount, and they sum to the vector's total
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u1');
  IF v_stored IS DISTINCT FROM 618::numeric THEN
    RAISE EXCEPTION 'FAILED: jpy-no-decimals stored % for u1, expected 618', v_stored;
  END IF;
  SELECT amount INTO v_stored FROM public.expense_splits
  WHERE expense_id = v_expense AND user_id = (SELECT v FROM t_users WHERE k = 'u2');
  IF v_stored IS DISTINCT FROM 617::numeric THEN
    RAISE EXCEPTION 'FAILED: jpy-no-decimals stored % for u2, expected 617', v_stored;
  END IF;
  SELECT SUM(amount) INTO v_stored FROM public.expense_splits WHERE expense_id = v_expense;
  IF v_stored IS DISTINCT FROM 1235::numeric THEN
    RAISE EXCEPTION 'FAILED: jpy-no-decimals splits sum to %, expected 1235', v_stored;
  END IF;
END $$;

ROLLBACK;
