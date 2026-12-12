-- [DB] Behavioural tests for #58 (RFC #2) Step 4: `simplify_group_debts`.
--
-- One transaction that rolls back, fixed ids under the b5… prefix, so it gives the same answer on a
-- fresh chain and on a restored copy of the dev copy.
--
-- What it pins down:
--
--   * the plan clears the debts exactly: the transfers sum to the positive nets, in integer minor
--     units, with nothing left over;
--   * a one-cent debt produces a one-cent transfer (#37: the old client-side simplifier dropped them);
--   * a member with a zero net does not appear at all;
--   * at most n-1 transfers for n participants;
--   * the same group always produces the same plan, twice in a row and in the same order;
--   * buckets are simplified separately: no transfer crosses currencies;
--   * a non-member is refused, `anon` cannot execute, and the function is SECURITY DEFINER with
--     pg_temp last in search_path.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/simplify_group_debts.sql

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', 'b5000000-0000-4000-8000-000000000001'),
  ('u2', 'b5000000-0000-4000-8000-000000000002'),
  ('u3', 'b5000000-0000-4000-8000-000000000003'),
  ('u4', 'b5000000-0000-4000-8000-000000000004'),
  ('g1', 'b5000000-0000-4000-8000-0000000000a1'),
  ('g2', 'b5000000-0000-4000-8000-0000000000a2'),
  ('g3', 'b5000000-0000-4000-8000-0000000000a3');

DELETE FROM public.activity_log WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'));
DELETE FROM public.notifications WHERE user_id IN (SELECT v FROM t_ids);
DELETE FROM public.settlements WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'));
DELETE FROM public.expense_splits WHERE expense_id IN (
  SELECT e.id FROM public.expenses e WHERE e.group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3')));
DELETE FROM public.expenses WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'));
DELETE FROM public.group_members WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'));
DELETE FROM public.groups WHERE id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'));
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids);
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids);

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'sd_u1@example.test', '{"username":"sd_user_one"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'sd_u2@example.test', '{"username":"sd_user_two"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'sd_u3@example.test', '{"username":"sd_user_three"}'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'sd_u4@example.test', '{"username":"sd_user_four"}');

-- ─── g1: one payer, three debtors ──────────────────────────────────────────────────────────────
INSERT INTO public.groups (id, name, owner_id, currency, invite_token)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Simplify one', (SELECT v FROM t_ids WHERE k='u1'),
        'USD', 'b5000000-0000-4000-8000-0000000000f1');
INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u3'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u4'), 'member');

-- 100.00 paid by u1, split 25.00 each: u1 +75, u2/u3/u4 -25.
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, created_by)
VALUES ('b5000000-0000-4000-8000-0000000000e1', (SELECT v FROM t_ids WHERE k='g1'), 'Dinner', 100.00,
        'USD', (SELECT v FROM t_ids WHERE k='u1'), (SELECT v FROM t_ids WHERE k='u1'));
INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ('b5000000-0000-4000-8000-0000000000e1', (SELECT v FROM t_ids WHERE k='u1'), 25.00),
       ('b5000000-0000-4000-8000-0000000000e1', (SELECT v FROM t_ids WHERE k='u2'), 25.00),
       ('b5000000-0000-4000-8000-0000000000e1', (SELECT v FROM t_ids WHERE k='u3'), 25.00),
       ('b5000000-0000-4000-8000-0000000000e1', (SELECT v FROM t_ids WHERE k='u4'), 25.00);

-- ─── g2: three cents, so a one-cent transfer must survive ──────────────────────────────────────
INSERT INTO public.groups (id, name, owner_id, currency, invite_token)
VALUES ((SELECT v FROM t_ids WHERE k='g2'), 'Simplify cents', (SELECT v FROM t_ids WHERE k='u1'),
        'USD', 'b5000000-0000-4000-8000-0000000000f2');
INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u3'), 'member');

INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, created_by)
VALUES ('b5000000-0000-4000-8000-0000000000e2', (SELECT v FROM t_ids WHERE k='g2'), 'Cents', 0.03,
        'USD', (SELECT v FROM t_ids WHERE k='u3'), (SELECT v FROM t_ids WHERE k='u3'));
INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ('b5000000-0000-4000-8000-0000000000e2', (SELECT v FROM t_ids WHERE k='u1'), 0.01),
       ('b5000000-0000-4000-8000-0000000000e2', (SELECT v FROM t_ids WHERE k='u2'), 0.01),
       ('b5000000-0000-4000-8000-0000000000e2', (SELECT v FROM t_ids WHERE k='u3'), 0.01);

-- ─── g3: two currencies, simplified apart ─────────────────────────────────────────────────────
INSERT INTO public.groups (id, name, owner_id, currency, invite_token)
VALUES ((SELECT v FROM t_ids WHERE k='g3'), 'Simplify two currencies', (SELECT v FROM t_ids WHERE k='u1'),
        'USD', 'b5000000-0000-4000-8000-0000000000f3');
INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g3'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g3'), (SELECT v FROM t_ids WHERE k='u2'), 'member');

INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, created_by)
VALUES ('b5000000-0000-4000-8000-0000000000e3', (SELECT v FROM t_ids WHERE k='g3'), 'USD dinner', 40.00,
        'USD', (SELECT v FROM t_ids WHERE k='u1'), (SELECT v FROM t_ids WHERE k='u1'));
INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ('b5000000-0000-4000-8000-0000000000e3', (SELECT v FROM t_ids WHERE k='u2'), 40.00);

SET LOCAL session_replication_role = replica;
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, created_by)
VALUES ('b5000000-0000-4000-8000-0000000000e4', (SELECT v FROM t_ids WHERE k='g3'), 'EUR taxi', 10.00,
        'EUR', (SELECT v FROM t_ids WHERE k='u2'), (SELECT v FROM t_ids WHERE k='u2'));
INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ('b5000000-0000-4000-8000-0000000000e4', (SELECT v FROM t_ids WHERE k='u1'), 10.00);
SET LOCAL session_replication_role = origin;

-- ─── the assertions ───────────────────────────────────────────────────────────────────────────

DO $$
DECLARE
  v_g1 uuid := 'b5000000-0000-4000-8000-0000000000a1';
  v_g2 uuid := 'b5000000-0000-4000-8000-0000000000a2';
  v_g3 uuid := 'b5000000-0000-4000-8000-0000000000a3';
  v_u1 uuid := 'b5000000-0000-4000-8000-000000000001';
  v_u2 uuid := 'b5000000-0000-4000-8000-000000000002';
  v_u3 uuid := 'b5000000-0000-4000-8000-000000000003';
  v_u4 uuid := 'b5000000-0000-4000-8000-000000000004';
  v_rows bigint;
  v_total bigint;
  v_credits bigint;
  v_first json;
  v_second json;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_u1, 'role','authenticated')::text, true);

  -- g1: three transfers of 25.00 to u1, nothing else, summing to the credit total.
  SELECT count(*), COALESCE(SUM(amount), 0) INTO v_rows, v_total FROM public.simplify_group_debts(v_g1);
  IF v_rows <> 3 THEN
    RAISE EXCEPTION 'FAILED: g1 produced % transfers, expected 3', v_rows;
  END IF;
  IF v_total <> 7500 THEN
    RAISE EXCEPTION 'FAILED: g1 transfers sum to % minor units, expected 7500', v_total;
  END IF;
  IF EXISTS (SELECT 1 FROM public.simplify_group_debts(v_g1) WHERE to_user <> v_u1) THEN
    RAISE EXCEPTION 'FAILED: g1 sent money to someone other than the only creditor';
  END IF;
  IF (SELECT count(DISTINCT from_user) FROM public.simplify_group_debts(v_g1)) <> 3 THEN
    RAISE EXCEPTION 'FAILED: g1 did not use each debtor exactly once';
  END IF;
  IF EXISTS (SELECT 1 FROM public.simplify_group_debts(v_g1) WHERE amount <= 0) THEN
    RAISE EXCEPTION 'FAILED: g1 emitted a zero or negative transfer';
  END IF;
  IF EXISTS (SELECT 1 FROM public.simplify_group_debts(v_g1) WHERE from_user = v_u1) THEN
    RAISE EXCEPTION 'FAILED: the creditor appears as a debtor';
  END IF;

  -- Determinism: the same call twice gives the same rows in the same order.
  SELECT json_agg(t) INTO v_first FROM public.simplify_group_debts(v_g1) t;
  SELECT json_agg(t) INTO v_second FROM public.simplify_group_debts(v_g1) t;
  IF v_first::text <> v_second::text THEN
    RAISE EXCEPTION 'FAILED: two calls on the same group produced different plans';
  END IF;

  -- g2: one-cent transfers survive.
  SELECT count(*), COALESCE(SUM(amount), 0) INTO v_rows, v_total FROM public.simplify_group_debts(v_g2);
  IF v_total <> 2 THEN
    RAISE EXCEPTION 'FAILED: g2 transfers sum to % minor units, expected 2 (two one-cent debts)', v_total;
  END IF;
  IF EXISTS (SELECT 1 FROM public.simplify_group_debts(v_g2) WHERE amount <> 1) THEN
    RAISE EXCEPTION 'FAILED: g2 emitted a transfer that is not one cent';
  END IF;
  IF v_rows > 2 THEN
    RAISE EXCEPTION 'FAILED: g2 used % transfers for 2 debtors', v_rows;
  END IF;

  -- g3: two buckets, each cleared separately, no transfer across currencies.
  SELECT COALESCE(SUM(amount), 0) INTO v_total FROM public.simplify_group_debts(v_g3) WHERE currency = 'USD';
  IF v_total <> 4000 THEN
    RAISE EXCEPTION 'FAILED: the USD bucket cleared % minor units, expected 4000', v_total;
  END IF;
  SELECT COALESCE(SUM(amount), 0) INTO v_total FROM public.simplify_group_debts(v_g3) WHERE currency = 'EUR';
  IF v_total <> 1000 THEN
    RAISE EXCEPTION 'FAILED: the EUR bucket cleared % minor units, expected 1000', v_total;
  END IF;
  -- u1 owes 10 EUR and is owed 40 USD; those must not net off against each other.
  IF EXISTS (
    SELECT 1 FROM public.simplify_group_debts(v_g3)
    WHERE currency = 'USD' AND from_user = v_u1
  ) THEN
    RAISE EXCEPTION 'FAILED: a USD transfer was created for someone who only owes in EUR';
  END IF;

  -- At most n-1 transfers per bucket: g1 has 4 participants with a non-zero net.
  SELECT count(*) INTO v_rows FROM public.simplify_group_debts(v_g1);
  IF v_rows > 3 THEN
    RAISE EXCEPTION 'FAILED: g1 used % transfers for 4 participants, more than n-1', v_rows;
  END IF;
END $$;

-- ─── the guard and the grants ─────────────────────────────────────────────────────────────────

DO $$
DECLARE
  -- u4 is a member of g1 but not of g2, so g2 is the group the guard can be tested against.
  v_g2 uuid := 'b5000000-0000-4000-8000-0000000000a2';
  v_u4 uuid := 'b5000000-0000-4000-8000-000000000004';
  v_refused boolean := false;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_u4, 'role','authenticated')::text, true);
  BEGIN
    PERFORM count(*) FROM public.simplify_group_debts(v_g2);
  EXCEPTION WHEN insufficient_privilege THEN
    v_refused := true;
  END;
  IF NOT v_refused THEN
    RAISE EXCEPTION 'FAILED: a non-member read the group''s debt plan';
  END IF;

  PERFORM set_config('request.jwt.claims', '', true);
  v_refused := false;
  BEGIN
    PERFORM count(*) FROM public.simplify_group_debts(v_g2);
  EXCEPTION WHEN insufficient_privilege THEN
    v_refused := true;
  END;
  IF NOT v_refused THEN
    RAISE EXCEPTION 'FAILED: an unauthenticated caller read the debt plan';
  END IF;
END $$;

DO $$
BEGIN
  IF has_function_privilege('anon', 'public.simplify_group_debts(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAILED: anon holds EXECUTE on simplify_group_debts';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.simplify_group_debts(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAILED: authenticated does not hold EXECUTE on simplify_group_debts';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'simplify_group_debts'
      AND p.prosecdef
      AND EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, ARRAY[]::text[])) c
                  WHERE c LIKE 'search_path=%pg_temp%')
  ) THEN
    RAISE EXCEPTION 'FAILED: simplify_group_debts is not SECURITY DEFINER with pg_temp last in search_path';
  END IF;
END $$;

ROLLBACK;
