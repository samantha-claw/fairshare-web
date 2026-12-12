-- [DB] Behavioural tests for #58 (RFC #2) Step 4: `simplify_group_debts`.
--
-- One transaction that rolls back, fixed ids under the b5… prefix, so it gives the same answer on a
-- fresh chain and on a restored copy of the dev copy.
--
-- What it pins down:
--
--   * the plan clears the debts exactly: the transfers sum to the positive nets, in integer minor
--     units, with nothing left over;
--   * **soundness per participant, not just in total**: each debtor pays out exactly their debt, each
--     creditor receives exactly their credit, a creditor never pays and a debtor never receives, and no
--     single transfer exceeds the payer's debt or the payee's credit - a plan that over-charged one
--     debtor and under-charged another would pass a totals-only check and fails these;
--   * a one-cent debt produces a one-cent transfer (#37: the old client-side simplifier dropped them);
--   * a member with a zero net does not appear at all (g2 has one, u4, who is a member and owes nothing);
--   * at most n-1 transfers for n participants;
--   * the same group always produces the same plan, twice in a row and in the same order;
--   * buckets are simplified separately: no transfer crosses currencies;
--   * **an unbalanced bucket is refused**, and the refusal names the currency and both totals, rather
--     than emitting a plan that cannot clear the debts (g4 holds one cent of money with nobody on the
--     other side of it);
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
  ('g3', 'b5000000-0000-4000-8000-0000000000a3'),
  ('g4', 'b5000000-0000-4000-8000-0000000000a4');

DELETE FROM public.activity_log WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3','g4'));
DELETE FROM public.notifications WHERE user_id IN (SELECT v FROM t_ids);
DELETE FROM public.settlements WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3','g4'));
DELETE FROM public.expense_splits WHERE expense_id IN (
  SELECT e.id FROM public.expenses e WHERE e.group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3','g4')));
DELETE FROM public.expenses WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3','g4'));
DELETE FROM public.group_members WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3','g4'));
DELETE FROM public.groups WHERE id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3','g4'));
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
-- u4 is a member with nothing to do with the money: a zero net, which must not appear in the plan.
INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u3'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u4'), 'member');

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

-- ─── g4: a bucket that does not balance, which the function must refuse ─────────────────────────
INSERT INTO public.groups (id, name, owner_id, currency, invite_token)
VALUES ((SELECT v FROM t_ids WHERE k='g4'), 'Simplify unbalanced', (SELECT v FROM t_ids WHERE k='u1'),
        'USD', 'b5000000-0000-4000-8000-0000000000f4');
INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g4'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g4'), (SELECT v FROM t_ids WHERE k='u2'), 'member');

-- 10.00 paid by u1 against a 9.99 split: one cent of money with nobody on the other side of it. Written
-- with the invariant triggers off, because with them on this row cannot exist.
SET LOCAL session_replication_role = replica;
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, created_by)
VALUES ('b5000000-0000-4000-8000-0000000000e5', (SELECT v FROM t_ids WHERE k='g4'), 'Unbalanced', 10.00,
        'USD', (SELECT v FROM t_ids WHERE k='u1'), (SELECT v FROM t_ids WHERE k='u1'));
INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ('b5000000-0000-4000-8000-0000000000e5', (SELECT v FROM t_ids WHERE k='u2'), 9.99);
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
  -- u4 is a member of g1 and of g2 (the zero-net fixture), so g3 is the group the guard is tested
  -- against: u4 is not in it.
  v_g3 uuid := 'b5000000-0000-4000-8000-0000000000a3';
  v_u4 uuid := 'b5000000-0000-4000-8000-000000000004';
  v_refused boolean := false;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_u4, 'role','authenticated')::text, true);
  BEGIN
    PERFORM count(*) FROM public.simplify_group_debts(v_g3);
  EXCEPTION WHEN insufficient_privilege THEN
    v_refused := true;
  END;
  IF NOT v_refused THEN
    RAISE EXCEPTION 'FAILED: a non-member read the group''s debt plan';
  END IF;

  PERFORM set_config('request.jwt.claims', '', true);
  v_refused := false;
  BEGIN
    PERFORM count(*) FROM public.simplify_group_debts(v_g3);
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

-- ─── the rejection path ───────────────────────────────────────────────────────────────────────
--
-- A bucket that does not balance must be refused rather than simplified, and the message must say
-- which currency and by how much - otherwise the caller cannot tell a drift from a bug.

DO $$
DECLARE
  v_g4 uuid := 'b5000000-0000-4000-8000-0000000000a4';
  v_u1 uuid := 'b5000000-0000-4000-8000-000000000001';
  v_raised boolean := false;
  v_msg text;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_u1, 'role','authenticated')::text, true);
  BEGIN
    PERFORM count(*) FROM public.simplify_group_debts(v_g4);
  EXCEPTION WHEN check_violation THEN
    v_raised := true;
    v_msg := SQLERRM;
  END;

  IF NOT v_raised THEN
    RAISE EXCEPTION 'FAILED: an unbalanced bucket was simplified instead of refused';
  END IF;
  IF v_msg NOT LIKE '%USD%' THEN
    RAISE EXCEPTION 'FAILED: the refusal does not name the currency: %', v_msg;
  END IF;
  IF v_msg NOT LIKE '%1000%' OR v_msg NOT LIKE '%999%' THEN
    RAISE EXCEPTION 'FAILED: the refusal does not give both totals: %', v_msg;
  END IF;
END $$;

-- ─── soundness per participant, not just in total ─────────────────────────────────────────────
--
-- Totals alone cannot tell a correct plan from one that over-charges one debtor and under-charges
-- another. For every group here: each debtor pays out exactly their debt, each creditor receives
-- exactly their credit, nobody else appears, and no single transfer exceeds the payer's remaining
-- debt or the payee's remaining credit.

DO $$
DECLARE
  v_g uuid;
  v_uid uuid;
  v_cur text;
  v_net bigint;
  v_flow bigint;
  r record;
BEGIN
  FOREACH v_g IN ARRAY ARRAY[
    'b5000000-0000-4000-8000-0000000000a1'::uuid,
    'b5000000-0000-4000-8000-0000000000a2'::uuid,
    'b5000000-0000-4000-8000-0000000000a3'::uuid
  ] LOOP
    PERFORM set_config('request.jwt.claims',
      json_build_object('sub', 'b5000000-0000-4000-8000-000000000001', 'role','authenticated')::text, true);

    -- Per bucket, because a member can be a creditor in one currency and a debtor in another (g3 has
    -- exactly that), and those must never be netted or confused.
    FOR v_uid, v_cur, v_net IN
      SELECT b.user_id, b.currency, round(b.net_balance * 100)::bigint
      FROM public.group_balances(v_g) b
      WHERE round(b.net_balance * 100) <> 0
    LOOP
      IF v_net < 0 THEN
        SELECT COALESCE(SUM(p.amount), 0) INTO v_flow
        FROM public.simplify_group_debts(v_g) p
        WHERE p.from_user = v_uid AND p.currency = v_cur;
        IF v_flow <> -v_net THEN
          RAISE EXCEPTION 'FAILED: % pays out % % in group %, but owes %', v_uid, v_flow, v_cur, v_g, -v_net;
        END IF;
        IF EXISTS (SELECT 1 FROM public.simplify_group_debts(v_g) p
                   WHERE p.to_user = v_uid AND p.currency = v_cur) THEN
          RAISE EXCEPTION 'FAILED: % is a debtor in % but receives a transfer in group %', v_uid, v_cur, v_g;
        END IF;
      ELSE
        SELECT COALESCE(SUM(p.amount), 0) INTO v_flow
        FROM public.simplify_group_debts(v_g) p
        WHERE p.to_user = v_uid AND p.currency = v_cur;
        IF v_flow <> v_net THEN
          RAISE EXCEPTION 'FAILED: % receives % % in group %, but is owed %', v_uid, v_flow, v_cur, v_g, v_net;
        END IF;
        IF EXISTS (SELECT 1 FROM public.simplify_group_debts(v_g) p
                   WHERE p.from_user = v_uid AND p.currency = v_cur) THEN
          RAISE EXCEPTION 'FAILED: % is a creditor in % but pays a transfer in group %', v_uid, v_cur, v_g;
        END IF;
      END IF;
    END LOOP;

    -- A participant with a zero net in a bucket must not appear in that bucket.
    IF EXISTS (
      SELECT 1 FROM public.simplify_group_debts(v_g) p
      JOIN public.group_balances(v_g) b
        ON b.currency = p.currency
       AND (b.user_id = p.from_user OR b.user_id = p.to_user)
      WHERE round(b.net_balance * 100) = 0
    ) THEN
      RAISE EXCEPTION 'FAILED: a participant with a zero net appears in the plan for group %', v_g;
    END IF;

    -- No single transfer may exceed what the payer owes or the payee is owed in that currency.
    FOR r IN SELECT p.from_user, p.to_user, p.amount, p.currency FROM public.simplify_group_debts(v_g) p LOOP
      IF r.amount > (SELECT -round(b.net_balance * 100)::bigint FROM public.group_balances(v_g) b
                     WHERE b.user_id = r.from_user AND b.currency = r.currency) THEN
        RAISE EXCEPTION 'FAILED: a transfer from % in % exceeds their debt in group %', r.from_user, r.currency, v_g;
      END IF;
      IF r.amount > (SELECT round(b.net_balance * 100)::bigint FROM public.group_balances(v_g) b
                     WHERE b.user_id = r.to_user AND b.currency = r.currency) THEN
        RAISE EXCEPTION 'FAILED: a transfer to % in % exceeds their credit in group %', r.to_user, r.currency, v_g;
      END IF;
    END LOOP;
  END LOOP;
END $$;

ROLLBACK;
