-- [DB] Behavioural tests for #56 Stage 2B Step 2: the split-sum remediation.
--
-- This file covers the remediation migration (20261212120000_remediate_split_sums) and nothing else.
-- The deferred invariant triggers and the expense-currency guard are a separate migration with their
-- own test file, in their own PR, and none of those cases are asserted here.
--
-- The file runs inside one transaction that rolls back, so it leaves nothing behind. Fixtures use
-- fixed ids under the b2… prefix, so it gives the same answer on a fresh chain and on a restored copy
-- of the dev copy, where other rows exist.
--
-- What it pins down:
--
--   * the fixture really starts broken: 3.33 / 3.33 / 3.33 against 10.00 sums to 9.99;
--   * the remediation turns it into something that sums to 10.00 exactly, moves no row by more than
--     one cent, and puts the leftover cent on the lowest user_id;
--   * the remediation is idempotent: a second call changes nothing;
--   * only the row whose amount actually moves is reported, not every row in scope.
--
-- The fixture writes the broken expense with `session_replication_role = replica`, which is how a
-- row like that can exist at all: it is the pre-trigger state the remediation exists to clean up.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/split_sum_remediation.sql

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', 'b2000000-0000-4000-8000-000000000001'),
  ('u2', 'b2000000-0000-4000-8000-000000000002'),
  ('u3', 'b2000000-0000-4000-8000-000000000003'),
  ('g',  'b2000000-0000-4000-8000-0000000000a1'),
  ('e1', 'b2000000-0000-4000-8000-0000000000e1');

-- Clean slate, so a re-run cannot inherit anything from a previous failure.
DELETE FROM public.activity_log WHERE group_id = (SELECT v FROM t_ids WHERE k='g');
DELETE FROM public.notifications WHERE user_id IN (SELECT v FROM t_ids);
-- public.balances is retired (#58): it is archived as balances_archive and nothing writes it.
DELETE FROM public.expense_splits WHERE expense_id = (SELECT v FROM t_ids WHERE k='e1');
DELETE FROM public.expenses WHERE id = (SELECT v FROM t_ids WHERE k='e1');
DELETE FROM public.group_members WHERE group_id = (SELECT v FROM t_ids WHERE k='g');
DELETE FROM public.groups WHERE id = (SELECT v FROM t_ids WHERE k='g');
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'sr_u1@example.test', '{"username":"sr_user_one"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'sr_u2@example.test', '{"username":"sr_user_two"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'sr_u3@example.test', '{"username":"sr_user_three"}');

INSERT INTO public.groups (id, name, owner_id, currency, invite_token)
VALUES ((SELECT v FROM t_ids WHERE k='g'), 'Split sum group', (SELECT v FROM t_ids WHERE k='u1'),
        'USD', 'b2000000-0000-4000-8000-0000000000f1');

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g'), (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g'), (SELECT v FROM t_ids WHERE k='u3'), 'member');

-- The defect itself: 10.00 split three ways by the percentage branch, which rounds each share and
-- never distributes the remainder. Written with the invariant triggers switched off, because that is
-- the only way a row like this can exist once they are in place - which is the point of the migration
-- that repairs the ones that already do.
SET LOCAL session_replication_role = replica;
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='g'), 'Three ways', 10.00,
        'USD', (SELECT v FROM t_ids WHERE k='u1'), 'percentage', (SELECT v FROM t_ids WHERE k='u1'));
INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u1'), 3.33),
       ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u2'), 3.33),
       ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u3'), 3.33);
SET LOCAL session_replication_role = origin;

-- ─── the remediation ─────────────────────────────────────────────────────────────────────────────

DO $$
DECLARE
  v_ids uuid[] := ARRAY[
    'b2000000-0000-4000-8000-0000000000e1'::uuid,
    'b2000000-0000-4000-8000-000000000001'::uuid,
    'b2000000-0000-4000-8000-000000000002'::uuid,
    'b2000000-0000-4000-8000-000000000003'::uuid];
  v_expense uuid := v_ids[1];
  v_sum numeric;
  v_changed bigint;
  v_max_delta numeric;
  v_lowest_extra numeric;
  v_again bigint;
BEGIN
  SELECT COALESCE(SUM(amount), 0) INTO v_sum
  FROM public.expense_splits WHERE expense_id = v_expense;

  IF v_sum <> 9.99 THEN
    RAISE EXCEPTION 'FAILED: the fixture should start one cent short, found %', v_sum;
  END IF;

  -- Only rows whose amount actually moves are reported: with 3.33 / 3.33 / 3.33 against 10.00 the
  -- leftover cent goes to one member, so exactly one row changes.
  SELECT count(*) INTO v_changed FROM public.remediate_split_sums();

  IF v_changed <> 1 THEN
    RAISE EXCEPTION 'FAILED: remediation reported % changed row(s), expected 1', v_changed;
  END IF;

  SELECT COALESCE(SUM(amount), 0) INTO v_sum
  FROM public.expense_splits WHERE expense_id = v_expense;

  IF v_sum <> 10.00 THEN
    RAISE EXCEPTION 'FAILED: splits sum to % after remediation, expected 10.00', v_sum;
  END IF;

  -- No row may move by more than one cent: the repair redistributes, it does not reprice.
  SELECT max(ABS(amount - 3.33)) INTO v_max_delta
  FROM public.expense_splits WHERE expense_id = v_expense;

  IF v_max_delta > 0.01 THEN
    RAISE EXCEPTION 'FAILED: a split moved by %, more than one cent', v_max_delta;
  END IF;

  -- The leftover cent goes to the lowest user_id, which is the tie-break the money module uses.
  SELECT amount INTO v_lowest_extra
  FROM public.expense_splits
  WHERE expense_id = v_expense
  ORDER BY user_id ASC
  LIMIT 1;

  IF v_lowest_extra <> 3.34 THEN
    RAISE EXCEPTION 'FAILED: the lowest user_id holds %, expected the leftover cent (3.34)', v_lowest_extra;
  END IF;

  SELECT count(*) INTO v_again FROM public.remediate_split_sums();

  IF v_again <> 0 THEN
    RAISE EXCEPTION 'FAILED: a second remediation changed % row(s); it is not idempotent', v_again;
  END IF;
END $$;

ROLLBACK;
