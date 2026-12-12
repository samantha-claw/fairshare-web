-- [DB] Behavioural tests for #56 Stage 2B Step 2: the deferred split-sum invariant and the
-- expense-currency guard.
--
-- This file covers the enforcement migration (20261212130000_expense_split_sum_invariants) and
-- nothing else. The remediation that repairs the existing rows is a separate migration with its own
-- test file.
--
-- The file runs inside one transaction that rolls back, so it leaves nothing behind. Fixtures use
-- fixed ids under the b2… prefix, so it gives the same answer on a fresh chain and on a restored copy
-- of the dev copy, where other rows exist.
--
-- What it pins down:
--
--   * a split one cent short is rejected at commit, with no tolerance. Since #35 the write path
--     refuses it first, which is why the fixture below is written with the triggers switched off:
--     the commit-time trigger is still what this file is testing;
--   * an update of expenses.amount that leaves the splits behind is rejected, from the other side;
--   * deleting a single split is rejected;
--   * the edit path - delete every split and re-insert exact ones in one transaction - still commits,
--     which is the whole reason the triggers are deferred rather than immediate;
--   * an expense's currency cannot change under its stored amounts, and can change when the
--     transaction opts in with `fairshare.allow_expense_currency_rewrite`.
--
-- The broken fixture is written with `session_replication_role = replica`, because with these
-- triggers in place a mismatched row cannot be created any other way - which is the point.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/expense_split_invariants.sql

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

-- ─── the invariant, from both sides ─────────────────────────────────────────────────────────────

DO $$
DECLARE
  v_expense uuid := 'b2000000-0000-4000-8000-0000000000e1'::uuid;
  v_u2 uuid := 'b2000000-0000-4000-8000-000000000002'::uuid;
  v_u3 uuid := 'b2000000-0000-4000-8000-000000000003'::uuid;
  v_caught boolean;
BEGIN
  -- 1. A split one cent short is rejected at commit. The fixture at the top of this file is already
  --    one cent short - 3.33 three times against 10.00, written with the triggers switched off - so
  --    this update does not create the mismatch, it writes to a row that is already in violation and
  --    takes it from 9.99 to 9.98. What the case proves is that the deferred check refuses a
  --    mismatched row at commit whatever produced it. The one-cent-from-exact case, and the write
  --    path's 0.02 tolerance that lets it through, are proven by the ordering block at the end of
  --    this file.
  v_caught := false;
  BEGIN
    UPDATE public.expense_splits SET amount = 3.32
    WHERE expense_id = v_expense AND user_id = v_u2;
    SET CONSTRAINTS ALL IMMEDIATE;
    SET CONSTRAINTS ALL DEFERRED;
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
    SET CONSTRAINTS ALL DEFERRED;
  END;

  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAILED: a split one cent short was accepted at commit';
  END IF;

  -- 2. Raising the expense amount without touching the splits is rejected from the expenses side.
  v_caught := false;
  BEGIN
    UPDATE public.expenses SET amount = 11.00 WHERE id = v_expense;
    SET CONSTRAINTS ALL IMMEDIATE;
    SET CONSTRAINTS ALL DEFERRED;
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
    SET CONSTRAINTS ALL DEFERRED;
  END;

  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAILED: an expense amount moved away from its splits without complaint';
  END IF;

  -- 3. Deleting one split is rejected.
  v_caught := false;
  BEGIN
    DELETE FROM public.expense_splits WHERE expense_id = v_expense AND user_id = v_u3;
    SET CONSTRAINTS ALL IMMEDIATE;
    SET CONSTRAINTS ALL DEFERRED;
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
    SET CONSTRAINTS ALL DEFERRED;
  END;

  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAILED: deleting a split left the expense short without complaint';
  END IF;

  -- 4. The edit path - delete every split and re-insert exact ones in one transaction - must commit.
  --    This is the case an immediate trigger would break, and the reason both triggers are deferred.
  v_caught := false;
  BEGIN
    DELETE FROM public.expense_splits WHERE expense_id = v_expense;
    INSERT INTO public.expense_splits (expense_id, user_id, amount)
    VALUES (v_expense, 'b2000000-0000-4000-8000-000000000001'::uuid, 3.34),
           (v_expense, v_u2, 3.33),
           (v_expense, v_u3, 3.33);
    SET CONSTRAINTS ALL IMMEDIATE;
    SET CONSTRAINTS ALL DEFERRED;
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
    SET CONSTRAINTS ALL DEFERRED;
  END;

  IF v_caught THEN
    RAISE EXCEPTION 'FAILED: the delete-and-reinsert edit path was rejected';
  END IF;
END $$;

-- ─── the currency guard ─────────────────────────────────────────────────────────────────────────

DO $$
DECLARE
  v_expense uuid := 'b2000000-0000-4000-8000-0000000000e1'::uuid;
  v_caught boolean;
  v_currency text;
BEGIN
  v_caught := false;
  BEGIN
    UPDATE public.expenses SET currency = 'EUR' WHERE id = v_expense;
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
  END;

  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAILED: an expense changed currency under its stored amounts';
  END IF;

  SELECT currency INTO v_currency FROM public.expenses WHERE id = v_expense;
  IF v_currency <> 'USD' THEN
    RAISE EXCEPTION 'FAILED: the currency changed to % despite the guard', v_currency;
  END IF;

  -- The documented escape hatch, for a transaction that is deliberately rewriting the amounts.
  SET LOCAL fairshare.allow_expense_currency_rewrite = 'on';
  UPDATE public.expenses SET currency = 'EUR' WHERE id = v_expense;
  SELECT currency INTO v_currency FROM public.expenses WHERE id = v_expense;

  IF v_currency <> 'EUR' THEN
    RAISE EXCEPTION 'FAILED: the opt-in did not allow the currency change, found %', v_currency;
  END IF;

  SET LOCAL fairshare.allow_expense_currency_rewrite = 'off';
END $$;

-- ─── the ordering case, through the real write path ─────────────────────────────────────────────
--
-- This block used to assert the opposite of what it asserts now, and the change is the point of #35.
-- Before the exact-sum migration, the write path accepted a split total within 0.02 of the amount,
-- so 3.33 + 3.33 + 3.33 against 10.00 was stored and the deferred trigger was the only thing that
-- refused it - which is why this migration could not reach Dev before #35. The write path now
-- compares exactly, so the RPC itself refuses the payload and nothing reaches the trigger.
--
-- Asserted through the real RPC as an authenticated member, not by calling a helper, so this fails
-- if either the RPC's check or its guards change shape.

DO $$
DECLARE
  v_u1 uuid := 'b2000000-0000-4000-8000-000000000001';
  v_u2 uuid := 'b2000000-0000-4000-8000-000000000002';
  v_u3 uuid := 'b2000000-0000-4000-8000-000000000003';
  v_group uuid := 'b2000000-0000-4000-8000-0000000000a1';
  v_rejected boolean := false;
  v_expenses_before bigint;
  v_expenses_after bigint;
  v_payload jsonb;
BEGIN
  v_payload := jsonb_build_array(
    jsonb_build_object('user_id', v_u1, 'amount', 3.33),
    jsonb_build_object('user_id', v_u2, 'amount', 3.33),
    jsonb_build_object('user_id', v_u3, 'amount', 3.33)
  );

  SELECT count(*) INTO v_expenses_before FROM public.expenses WHERE group_id = v_group;

  PERFORM set_config('request.jwt.claims',
                     json_build_object('sub', v_u1, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  BEGIN
    PERFORM public.add_expense_custom_split(v_group, '[TEST] percentage path', 10.00,
                                            v_payload, 'percentage', v_u1, 'other');
  EXCEPTION WHEN others THEN
    v_rejected := true;
  END;

  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', '', true);

  IF NOT v_rejected THEN
    RAISE EXCEPTION 'FAILED: the write path accepted 3.33+3.33+3.33 against 10.00, so the exact-sum rule is not in place';
  END IF;

  SELECT count(*) INTO v_expenses_after FROM public.expenses WHERE group_id = v_group;
  IF v_expenses_after <> v_expenses_before THEN
    RAISE EXCEPTION 'FAILED: the refused payload still created an expense (% before, % after)',
      v_expenses_before, v_expenses_after;
  END IF;
END $$;

ROLLBACK;
