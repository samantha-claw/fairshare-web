-- [API] Behavioural test for #406: a recent-expense row comes back with the currency the expense was
-- recorded in, not only its group's current currency.
--
-- The defect this closes is a label that is right until a group's currency moves: `expenses.currency` is
-- stamped at insert and frozen by `20261212130000_expense_split_sum_invariants`, while `groups.currency`
-- can still change. So the case that matters cannot be built by inserting a row with a currency that
-- disagrees with its group - the trigger overwrites it. It is built by inserting the expense first and
-- moving the group afterwards, which is what this file does.
--
-- What the assertions can and cannot say: the RPC must return the recorded value on the row
-- (`recent_expenses[n].currency`), and it must still return the group's current value where it always
-- did (`expense_group.currency`), because the client keeps that as its fallback arm. What this file
-- cannot prove is which of the two the UI draws - that is the display test in
-- tests/dashboard-recent-currency.test.tsx and tests/category-chart-currency.test.tsx.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/dashboard_recorded_currency.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job. Everything runs inside one transaction
-- and rolls back, so it leaves nothing behind.

\set ON_ERROR_STOP on
BEGIN;

-- Fixtures ----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', 'a1111111-1111-1111-1111-111111111111'),  -- owner of g1, paid both expenses
  ('u2', 'a2222222-2222-2222-2222-222222222222'),  -- member of g1, owes the other half
  ('g1', 'a4444444-4444-4444-4444-444444444444'),
  ('e1', 'a6666666-6666-6666-6666-666666666666'),  -- recorded in USD, before the group moved
  ('e2', 'a7777777-7777-7777-7777-777777777777');  -- recorded after the group moved to EGP

DELETE FROM public.expense_splits WHERE expense_id IN (SELECT v FROM t_ids WHERE k IN ('e1','e2'));
DELETE FROM public.expenses WHERE id IN (SELECT v FROM t_ids WHERE k IN ('e1','e2'));
DELETE FROM public.group_members WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.groups WHERE id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'dr_u1@example.test', '{"username":"dr_user_one"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'dr_u2@example.test', '{"username":"dr_user_two"}')
ON CONFLICT (id) DO NOTHING;

-- handle_new_user has already made these rows, so the display names are set rather than inserted:
-- ON CONFLICT DO NOTHING would leave the trigger's NULL and make the payer assertion below prove
-- nothing about the join.
INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'dr_user_one', 'User One'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'dr_user_two', 'User Two')
ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name;

INSERT INTO public.groups (id, name, owner_id, currency, created_at)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Recorded currency', (SELECT v FROM t_ids WHERE k='u1'), 'USD',
        now() - interval '2 days')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member')
ON CONFLICT DO NOTHING;

-- The expense is stamped with the group's currency at insert (validate_expense_currency overwrites
-- unconditionally), so this row is recorded in USD whatever the column says here.
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date, created_at)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='g1'), 'Dollars dinner', 100.00, 'USD',
        (SELECT v FROM t_ids WHERE k='u1'), 'equal', (SELECT v FROM t_ids WHERE k='u1'),
        current_date - 1, now() - interval '1 day')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u1'), 60.00),
       ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u2'), 40.00);

-- The group moves to EGP, and the expense keeps its recorded currency. #435 makes this unreachable
-- through the product (a group holding money cannot change currency), so the fixture says what it is
-- doing with the documented repair switch rather than pretending it is a user path.
SET LOCAL fairshare.allow_group_currency_change = 'on';
UPDATE public.groups SET currency = 'EGP' WHERE id = (SELECT v FROM t_ids WHERE k='g1');
SET LOCAL fairshare.allow_group_currency_change = 'off';

-- A second expense, after the move, is recorded in the group's new currency.
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date, created_at)
VALUES ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='g1'), 'Pounds lunch', 50.00, 'EGP',
        (SELECT v FROM t_ids WHERE k='u1'), 'equal', (SELECT v FROM t_ids WHERE k='u1'),
        current_date, now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='u1'), 30.00),
       ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='u2'), 20.00);

-- Helpers -----------------------------------------------------------------------------------------
CREATE FUNCTION pg_temp.call_as(p_role text, p_uid uuid, p_fn text, p_args text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  v_prev text := current_setting('role');
  v_out  jsonb;
BEGIN
  PERFORM set_config('role', p_role, true);
  IF p_uid IS NULL THEN
    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM set_config('request.jwt.claims', '{}', true);
  ELSE
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', p_role)::text, true);
  END IF;
  BEGIN
    EXECUTE format('SELECT to_jsonb(%s(%s))', p_fn, p_args) INTO v_out;
  EXCEPTION WHEN OTHERS THEN
    v_out := to_jsonb(SQLSTATE || '|' || SQLERRM);
  END;
  PERFORM set_config('role', v_prev, true);
  RETURN v_out;
END $$;

CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

GRANT EXECUTE ON FUNCTION pg_temp.call_as(text, uuid, text, text) TO authenticated, anon;
GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated, anon;

-- 1. the drift is real in the tables ---------------------------------------------------------------
DO $$
DECLARE
  v_e1 uuid := (SELECT v FROM t_ids WHERE k='e1');
  v_e2 uuid := (SELECT v FROM t_ids WHERE k='e2');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
BEGIN
  PERFORM pg_temp.check(
    (SELECT currency FROM public.expenses WHERE id = v_e1) = 'USD',
    'the first expense is recorded in USD');

  PERFORM pg_temp.check(
    (SELECT currency FROM public.groups WHERE id = v_g1) = 'EGP',
    'and its group has since moved to EGP, so the two disagree');

  PERFORM pg_temp.check(
    (SELECT currency FROM public.expenses WHERE id = v_e2) = 'EGP',
    'the expense created after the move is recorded in EGP');
END $$;

-- 2. the row carries its recorded currency, and the group's current one beside it -------------------
DO $$
DECLARE
  v_u1  uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_e1  uuid := (SELECT v FROM t_ids WHERE k='e1');
  v_e2  uuid := (SELECT v FROM t_ids WHERE k='e2');
  v_r   jsonb;
  v_row jsonb;
  v_row2 jsonb;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u1, 'public.get_dashboard_data', '');
  PERFORM pg_temp.check(
    jsonb_typeof(v_r -> 'recent_expenses') = 'array' AND jsonb_array_length(v_r -> 'recent_expenses') = 2,
    'the dashboard returns both recent expenses');

  SELECT value INTO v_row FROM jsonb_array_elements(v_r -> 'recent_expenses') AS e(value)
   WHERE (value ->> 'id')::uuid = v_e1;
  SELECT value INTO v_row2 FROM jsonb_array_elements(v_r -> 'recent_expenses') AS e(value)
   WHERE (value ->> 'id')::uuid = v_e2;

  PERFORM pg_temp.check(
    v_row ? 'currency',
    'the row carries a currency of its own, at the top level (#406)');

  PERFORM pg_temp.check(
    v_row ->> 'currency' = 'USD',
    'and it is the currency the expense was recorded in, not its group''s current one: '
    || COALESCE(v_row ->> 'currency', 'NULL'));

  PERFORM pg_temp.check(
    v_row -> 'expense_group' ->> 'currency' = 'EGP',
    'while expense_group still reports the group''s current currency, which the client keeps as its fallback');

  PERFORM pg_temp.check(
    v_row2 ->> 'currency' = 'EGP',
    'a row recorded after the move reports the new currency, so the field tracks the expense and not the group');

  PERFORM pg_temp.check(
    (v_row ->> 'amount')::numeric = 100.00,
    'and the recorded amount is returned unchanged, so the label and the number describe the same money');

  -- The property, over every row: the field is present. expenses.currency is NOT NULL, so a NULL here
  -- would mean the select list lost the column rather than that the data is thin.
  PERFORM pg_temp.check(
    (SELECT count(*) FROM jsonb_array_elements(v_r -> 'recent_expenses') AS e(value)
      WHERE NOT (value ? 'currency') OR value ->> 'currency' IS NULL) = 0,
    'every recent row carries the field, because expenses.currency is NOT NULL');
END $$;

-- 3. the field is additive: nothing else in the row changed -----------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_e1 uuid := (SELECT v FROM t_ids WHERE k='e1');
  v_r  jsonb;
  v_row jsonb;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u1, 'public.get_dashboard_data', '');
  SELECT value INTO v_row FROM jsonb_array_elements(v_r -> 'recent_expenses') AS e(value)
   WHERE (value ->> 'id')::uuid = v_e1;

  PERFORM pg_temp.check(
    v_row ->> 'name' = 'Dollars dinner' AND (v_row ->> 'group_id')::uuid = (SELECT v FROM t_ids WHERE k='g1'),
    'the keys the feed already read are still there and unchanged');

  PERFORM pg_temp.check(
    v_row -> 'paid_by_profile' ->> 'display_name' = 'User One',
    'including the payer profile, which is built from a different join');

  PERFORM pg_temp.check(
    v_row -> 'expense_group' ->> 'name' = 'Recorded currency',
    'and the group object still carries its name, so a consumer reading only that is unaffected');
END $$;

ROLLBACK;
