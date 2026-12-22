-- [DB] Behavioural tests for #58 (RFC #2, Option A) Step 3: the one balance definition.
--
-- Covers `public.group_balances` and `public.my_group_balances`. The file runs in one transaction that
-- rolls back, so it leaves nothing behind, and it uses fixed ids under the b3… prefix so it gives the
-- same answer on a fresh chain and on a restored copy of the dev copy.
--
-- What it pins down:
--
--   * every (group, currency) bucket sums to zero across its participants - the property the whole
--     model rests on. That property is **conditional on the splits summing to their expense amounts**,
--     which the #114 deferred triggers enforce on main and which the dev copy does not have yet. The
--     last block here inserts a deliberately drifted row and shows the sum going non-zero, so the
--     condition is pinned rather than assumed;
--   * a payer who is not a member of the group still appears and still carries their net, which is
--     the departed-member case #90 describes;
--   * a `completed` settlement moves money and a `rejected` one does not;
--   * a member with no activity still appears in the group's own currency bucket, so the UI list is
--     complete;
--   * parity with `get_group_balances` per member per group total, which is the comparison RFC #2
--     asks for while the old computation still exists;
--   * `anon` cannot execute either function, and a signed-in non-member is refused rather than shown
--     an empty list.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/group_balances.sql

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', 'b3000000-0000-4000-8000-000000000001'),
  ('u2', 'b3000000-0000-4000-8000-000000000002'),
  ('u3', 'b3000000-0000-4000-8000-000000000003'),
  ('u4', 'b3000000-0000-4000-8000-000000000004'),
  ('g',  'b3000000-0000-4000-8000-0000000000a1'),
  ('e1', 'b3000000-0000-4000-8000-0000000000e1'),
  ('e2', 'b3000000-0000-4000-8000-0000000000e2'),
  ('s1', 'b3000000-0000-4000-8000-0000000000c1'),
  ('s2', 'b3000000-0000-4000-8000-0000000000c2');

DELETE FROM public.activity_log WHERE group_id = (SELECT v FROM t_ids WHERE k='g');
DELETE FROM public.notifications WHERE user_id IN (SELECT v FROM t_ids);
-- public.balances is retired (#58): it is archived as balances_archive and nothing writes it.
DELETE FROM public.settlements WHERE id IN (SELECT v FROM t_ids WHERE k IN ('s1','s2'));
DELETE FROM public.expense_splits WHERE expense_id IN (SELECT v FROM t_ids WHERE k IN ('e1','e2'));
DELETE FROM public.expenses WHERE id IN (SELECT v FROM t_ids WHERE k IN ('e1','e2'));
DELETE FROM public.group_members WHERE group_id = (SELECT v FROM t_ids WHERE k='g');
DELETE FROM public.groups WHERE id = (SELECT v FROM t_ids WHERE k='g');
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3','u4'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3','u4'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'gb_u1@example.test', '{"username":"gb_user_one"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'gb_u2@example.test', '{"username":"gb_user_two"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'gb_u3@example.test', '{"username":"gb_user_three"}'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'gb_u4@example.test', '{"username":"gb_user_four"}');

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='g'), 'Balance group', (SELECT v FROM t_ids WHERE k='u1'),
        'USD');

-- u1 owns it, u2 and u3 are members, and u4 deliberately is not: u4 paid for an expense in this group
-- and owns a split, which is the "left the group but the money is still there" case.
INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g'), (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g'), (SELECT v FROM t_ids WHERE k='u3'), 'member');

-- e1: 100 USD paid by u1, split 50 / 50 between u1 and u2.
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, created_by)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='g'), 'Dinner', 100.00, 'USD',
        (SELECT v FROM t_ids WHERE k='u1'), (SELECT v FROM t_ids WHERE k='u1'));
INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u1'), 50.00),
       ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u2'), 50.00);

-- e2: 30 USD paid by u4, who is not a member, owed entirely by u3.
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, created_by)
VALUES ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='g'), 'Taxi', 30.00, 'USD',
        (SELECT v FROM t_ids WHERE k='u4'), (SELECT v FROM t_ids WHERE k='u4'));
INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='u3'), 30.00);

-- s1 is a completed settlement of 20 from u2 to u1, so u2's net improves by 20 and u1's worsens by 20.
-- s2 is rejected and must move nothing.
INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, currency, status, created_by)
VALUES ((SELECT v FROM t_ids WHERE k='s1'), (SELECT v FROM t_ids WHERE k='g'),
        (SELECT v FROM t_ids WHERE k='u2'), (SELECT v FROM t_ids WHERE k='u1'), 20.00, 'USD', 'completed',
        (SELECT v FROM t_ids WHERE k='u2')),
       ((SELECT v FROM t_ids WHERE k='s2'), (SELECT v FROM t_ids WHERE k='g'),
        (SELECT v FROM t_ids WHERE k='u3'), (SELECT v FROM t_ids WHERE k='u1'), 15.00, 'USD', 'rejected',
        (SELECT v FROM t_ids WHERE k='u3'));

-- ─── the definition ─────────────────────────────────────────────────────────────────────────────

DO $$
DECLARE
  v_g uuid := 'b3000000-0000-4000-8000-0000000000a1';
  v_u1 uuid := 'b3000000-0000-4000-8000-000000000001';
  v_u2 uuid := 'b3000000-0000-4000-8000-000000000002';
  v_u3 uuid := 'b3000000-0000-4000-8000-000000000003';
  v_u4 uuid := 'b3000000-0000-4000-8000-000000000004';
  v_net numeric;
  v_zero numeric;
  v_rows bigint;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_u1, 'role','authenticated')::text, true);

  -- Zero-sum per bucket.
  SELECT COALESCE(SUM(net_balance), 0) INTO v_zero FROM public.group_balances(v_g);
  IF v_zero <> 0 THEN
    RAISE EXCEPTION 'FAILED: the bucket does not sum to zero, it sums to %', v_zero;
  END IF;

  -- u1: paid 100, owes 50, received 20 -> +30.
  SELECT net_balance INTO v_net FROM public.group_balances(v_g) WHERE user_id = v_u1;
  IF v_net <> 30.00 THEN
    RAISE EXCEPTION 'FAILED: u1 net is %, expected 30.00', v_net;
  END IF;

  -- u2: paid 0, owes 50, sent 20 -> -30.
  SELECT net_balance INTO v_net FROM public.group_balances(v_g) WHERE user_id = v_u2;
  IF v_net <> -30.00 THEN
    RAISE EXCEPTION 'FAILED: u2 net is %, expected -30.00', v_net;
  END IF;

  -- u3: owes 30, and the rejected settlement must not touch that.
  SELECT net_balance INTO v_net FROM public.group_balances(v_g) WHERE user_id = v_u3;
  IF v_net <> -30.00 THEN
    RAISE EXCEPTION 'FAILED: u3 net is %, expected -30.00 - a rejected settlement moved money', v_net;
  END IF;

  -- u4 is not a member but paid 30, so they must appear with +30.
  SELECT net_balance INTO v_net FROM public.group_balances(v_g) WHERE user_id = v_u4;
  IF v_net IS NULL THEN
    RAISE EXCEPTION 'FAILED: the non-member payer does not appear in the balances at all';
  END IF;
  IF v_net <> 30.00 THEN
    RAISE EXCEPTION 'FAILED: the non-member payer net is %, expected 30.00', v_net;
  END IF;

  -- Every member appears in the group's own currency bucket, even with no activity.
  SELECT count(*) INTO v_rows
  FROM public.group_balances(v_g)
  WHERE currency = 'USD' AND user_id IN (v_u1, v_u2, v_u3);
  IF v_rows <> 3 THEN
    RAISE EXCEPTION 'FAILED: % of the 3 members appear in the USD bucket', v_rows;
  END IF;

  -- Parity with the old computation, per member, for this group.
  IF EXISTS (
    SELECT 1
    FROM public.get_group_balances(v_g) o
    LEFT JOIN (
      SELECT user_id, SUM(net_balance) AS net
      FROM public.group_balances(v_g) GROUP BY user_id
    ) n ON n.user_id = o.user_id
    WHERE n.net IS NULL OR ABS(n.net - o.net_balance) > 0.005
  ) THEN
    RAISE EXCEPTION 'FAILED: the new definition disagrees with get_group_balances for this group';
  END IF;
END $$;

-- ─── the guard and the grants ───────────────────────────────────────────────────────────────────

DO $$
DECLARE
  v_g uuid := 'b3000000-0000-4000-8000-0000000000a1';
  v_u4 uuid := 'b3000000-0000-4000-8000-000000000004';
  v_refused boolean := false;
BEGIN
  -- A signed-in non-member is refused, not shown an empty list.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_u4, 'role','authenticated')::text, true);
  BEGIN
    PERFORM count(*) FROM public.group_balances(v_g);
  EXCEPTION WHEN insufficient_privilege THEN
    v_refused := true;
  END;

  IF NOT v_refused THEN
    RAISE EXCEPTION 'FAILED: a non-member read the group balances';
  END IF;

  -- And with no claim at all, it refuses rather than returning nothing.
  PERFORM set_config('request.jwt.claims', '', true);
  v_refused := false;
  BEGIN
    PERFORM count(*) FROM public.group_balances(v_g);
  EXCEPTION WHEN insufficient_privilege THEN
    v_refused := true;
  END;

  IF NOT v_refused THEN
    RAISE EXCEPTION 'FAILED: an unauthenticated caller read the group balances';
  END IF;
END $$;

DO $$
BEGIN
  IF has_function_privilege('anon', 'public.group_balances(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAILED: anon holds EXECUTE on group_balances';
  END IF;
  IF has_function_privilege('anon', 'public.my_group_balances()', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAILED: anon holds EXECUTE on my_group_balances';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.group_balances(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAILED: authenticated does not hold EXECUTE on group_balances';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.my_group_balances()', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAILED: authenticated does not hold EXECUTE on my_group_balances';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN ('group_balances','my_group_balances')
      AND (p.prosecdef = false OR NOT EXISTS (
        SELECT 1 FROM unnest(coalesce(p.proconfig, ARRAY[]::text[])) c WHERE c LIKE 'search_path=%pg_temp%'))
  ) THEN
    RAISE EXCEPTION 'FAILED: a balance function is not SECURITY DEFINER with pg_temp last in search_path';
  END IF;
END $$;

-- ─── the set-returning form ────────────────────────────────────────────────────────────────────

DO $$
DECLARE
  v_u1 uuid := 'b3000000-0000-4000-8000-000000000001';
  v_g uuid := 'b3000000-0000-4000-8000-0000000000a1';
  v_groups bigint;
  v_nonzero bigint;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_u1, 'role','authenticated')::text, true);

  SELECT count(DISTINCT group_id) INTO v_groups FROM public.my_group_balances();
  IF v_groups < 1 THEN
    RAISE EXCEPTION 'FAILED: my_group_balances returned no groups for a member who has one';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.my_group_balances() WHERE group_id = v_g) THEN
    RAISE EXCEPTION 'FAILED: my_group_balances omits a group the caller belongs to';
  END IF;

  SELECT count(*) INTO v_nonzero
  FROM (SELECT group_id, currency, SUM(net_balance) n FROM public.my_group_balances() GROUP BY 1,2) t
  WHERE ABS(n) > 0.005;
  IF v_nonzero <> 0 THEN
    RAISE EXCEPTION 'FAILED: % bucket(s) from my_group_balances do not sum to zero', v_nonzero;
  END IF;
END $$;

-- ─── per-currency buckets ───────────────────────────────────────────────────────────────────────
--
-- One group, two currencies, and members who are on both sides of the two buckets. Every assertion
-- below is a number that changes if a row lands in the wrong bucket, which a per-user total would not
-- catch.

DO $$
DECLARE
  v_g uuid := 'b3000000-0000-4000-8000-0000000000a2';
  v_u1 uuid := 'b3000000-0000-4000-8000-000000000001';
  v_u2 uuid := 'b3000000-0000-4000-8000-000000000002';
  v_e3 uuid := 'b3000000-0000-4000-8000-0000000000e3';
  v_e4 uuid := 'b3000000-0000-4000-8000-0000000000e4';
  v_net numeric;
BEGIN
  INSERT INTO public.groups (id, name, owner_id, currency)
  VALUES (v_g, 'Two currency group', v_u1, 'USD')
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.group_members (group_id, user_id, role)
  VALUES (v_g, v_u1, 'owner'), (v_g, v_u2, 'member')
  ON CONFLICT DO NOTHING;

  -- 100 USD paid by u1, all of it owed by u2.
  INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, created_by)
  VALUES (v_e3, v_g, 'USD dinner', 100.00, 'USD', v_u1, v_u1) ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.expense_splits (expense_id, user_id, amount)
  VALUES (v_e3, v_u2, 100.00) ON CONFLICT DO NOTHING;

  -- 50 EUR paid by u2, all of it owed by u1. Written with the currency-forcing trigger off, which is
  -- how a legacy mixed-currency group looks.
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, created_by)
  VALUES (v_e4, v_g, 'EUR taxi', 50.00, 'EUR', v_u2, v_u2) ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.expense_splits (expense_id, user_id, amount)
  VALUES (v_e4, v_u1, 50.00) ON CONFLICT DO NOTHING;
  SET LOCAL session_replication_role = origin;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_u1, 'role','authenticated')::text, true);

  -- Both buckets exist and both are zero-sum.
  IF NOT EXISTS (SELECT 1 FROM public.group_balances(v_g) WHERE currency = 'USD') THEN
    RAISE EXCEPTION 'FAILED: the USD bucket is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.group_balances(v_g) WHERE currency = 'EUR') THEN
    RAISE EXCEPTION 'FAILED: the EUR bucket is missing';
  END IF;
  SELECT COALESCE(SUM(net_balance), 0) INTO v_net FROM public.group_balances(v_g) WHERE currency = 'USD';
  IF v_net <> 0 THEN
    RAISE EXCEPTION 'FAILED: the USD bucket sums to %', v_net;
  END IF;
  SELECT COALESCE(SUM(net_balance), 0) INTO v_net FROM public.group_balances(v_g) WHERE currency = 'EUR';
  IF v_net <> 0 THEN
    RAISE EXCEPTION 'FAILED: the EUR bucket sums to %', v_net;
  END IF;

  -- u1: +100 in USD, -50 in EUR. A row in the wrong bucket breaks these two numbers even though the
  -- per-user total across currencies would still be right.
  SELECT net_balance INTO v_net FROM public.group_balances(v_g) WHERE user_id = v_u1 AND currency = 'USD';
  IF v_net <> 100.00 THEN
    RAISE EXCEPTION 'FAILED: u1 USD net is %, expected 100.00', v_net;
  END IF;
  SELECT net_balance INTO v_net FROM public.group_balances(v_g) WHERE user_id = v_u1 AND currency = 'EUR';
  IF v_net <> -50.00 THEN
    RAISE EXCEPTION 'FAILED: u1 EUR net is %, expected -50.00', v_net;
  END IF;

  -- u2: the mirror image.
  SELECT net_balance INTO v_net FROM public.group_balances(v_g) WHERE user_id = v_u2 AND currency = 'USD';
  IF v_net <> -100.00 THEN
    RAISE EXCEPTION 'FAILED: u2 USD net is %, expected -100.00', v_net;
  END IF;
  SELECT net_balance INTO v_net FROM public.group_balances(v_g) WHERE user_id = v_u2 AND currency = 'EUR';
  IF v_net <> 50.00 THEN
    RAISE EXCEPTION 'FAILED: u2 EUR net is %, expected 50.00', v_net;
  END IF;

  -- And total_paid/total_owed follow the bucket, not the member.
  SELECT total_paid INTO v_net FROM public.group_balances(v_g) WHERE user_id = v_u1 AND currency = 'USD';
  IF v_net <> 100.00 THEN
    RAISE EXCEPTION 'FAILED: u1 USD total_paid is %, expected 100.00', v_net;
  END IF;
  SELECT total_owed INTO v_net FROM public.group_balances(v_g) WHERE user_id = v_u1 AND currency = 'USD';
  IF v_net <> 0.00 THEN
    RAISE EXCEPTION 'FAILED: u1 USD total_owed is %, expected 0.00 - an EUR split was counted in USD', v_net;
  END IF;
  SELECT total_owed INTO v_net FROM public.group_balances(v_g) WHERE user_id = v_u1 AND currency = 'EUR';
  IF v_net <> 50.00 THEN
    RAISE EXCEPTION 'FAILED: u1 EUR total_owed is %, expected 50.00', v_net;
  END IF;
END $$;

-- ─── the RPCs and the bucket ───────────────────────────────────────────────────────────────────
--
-- A settlement stamped in USD, in a group that has since moved to EUR. The settlement belongs to the
-- USD bucket, so it must not reduce what the member owes in EUR.

DO $$
DECLARE
  v_g uuid := 'b3000000-0000-4000-8000-0000000000a3';
  v_u1 uuid := 'b3000000-0000-4000-8000-000000000001';
  v_u2 uuid := 'b3000000-0000-4000-8000-000000000002';
  v_e5 uuid := 'b3000000-0000-4000-8000-0000000000e5';
  v_s3 uuid := 'b3000000-0000-4000-8000-0000000000c3';
  v_net numeric;
  v_refused boolean;
BEGIN
  INSERT INTO public.groups (id, name, owner_id, currency)
  VALUES (v_g, 'Currency moved group', v_u1, 'USD')
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.group_members (group_id, user_id, role)
  VALUES (v_g, v_u1, 'owner'), (v_g, v_u2, 'member')
  ON CONFLICT DO NOTHING;

  -- u2 owes u1 100 USD.
  INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, created_by)
  VALUES (v_e5, v_g, 'USD dinner', 100.00, 'USD', v_u1, v_u1) ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.expense_splits (expense_id, user_id, amount)
  VALUES (v_e5, v_u2, 100.00) ON CONFLICT DO NOTHING;

  -- A completed settlement of 40 USD, stamped while the group was still USD.
  INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, currency, status, created_by)
  VALUES (v_s3, v_g, v_u2, v_u1, 40.00, 'USD', 'completed', v_u2) ON CONFLICT (id) DO NOTHING;

  -- The group then moves to EUR. #435: a group holding money cannot change currency through the
  -- product, so the fixture uses the documented repair switch.
  SET LOCAL fairshare.allow_expense_currency_rewrite = 'on';
  PERFORM set_config('fairshare.allow_group_currency_change', 'on', true);
  UPDATE public.groups SET currency = 'EUR' WHERE id = v_g;
  PERFORM set_config('fairshare.allow_group_currency_change', 'off', true);

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_u1, 'role','authenticated')::text, true);

  -- u2's USD bucket is 60 (100 owed - 40 settled) and there is no EUR bucket with money in it.
  SELECT net_balance INTO v_net FROM public.group_balances(v_g) WHERE user_id = v_u2 AND currency = 'USD';
  IF v_net <> -60.00 THEN
    RAISE EXCEPTION 'FAILED: u2 USD net is %, expected -60.00', v_net;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.group_balances(v_g)
    WHERE user_id = v_u2 AND currency = 'EUR' AND net_balance <> 0
  ) THEN
    RAISE EXCEPTION 'FAILED: the USD settlement was counted in the EUR bucket';
  END IF;

  -- leave_group must see the same thing: u2 owes 60 USD, so leaving is refused and the message names
  -- USD, not EUR.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_u2, 'role','authenticated')::text, true);
  v_refused := false;
  BEGIN
    PERFORM public.leave_group(v_g);
  EXCEPTION WHEN check_violation THEN
    v_refused := true;
    IF SQLERRM NOT LIKE '%USD%' THEN
      RAISE EXCEPTION 'FAILED: leave_group named the wrong currency: %', SQLERRM;
    END IF;
    -- The amount is the discriminator: 60 is what is owed once the USD settlement is placed in the USD
    -- bucket. Crediting it to the group's current currency would report 100 instead.
    IF SQLERRM NOT LIKE '%60%' THEN
      RAISE EXCEPTION 'FAILED: leave_group reported the wrong amount, so the settlement went in the wrong bucket: %', SQLERRM;
    END IF;
  END;

  IF NOT v_refused THEN
    RAISE EXCEPTION 'FAILED: leave_group let a member leave owing 60 USD';
  END IF;
END $$;

-- ─── the zero-sum property is conditional, and pinned ──────────────────────────────────────────

DO $$
DECLARE
  v_g uuid := 'b3000000-0000-4000-8000-0000000000a4';
  v_u1 uuid := 'b3000000-0000-4000-8000-000000000001';
  v_u2 uuid := 'b3000000-0000-4000-8000-000000000002';
  v_e6 uuid := 'b3000000-0000-4000-8000-0000000000e6';
  v_net numeric;
BEGIN
  INSERT INTO public.groups (id, name, owner_id, currency)
  VALUES (v_g, 'Drifted group', v_u1, 'USD')
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.group_members (group_id, user_id, role)
  VALUES (v_g, v_u1, 'owner'), (v_g, v_u2, 'member')
  ON CONFLICT DO NOTHING;

  -- 10.00 paid by u1 with a split of 9.99: the drifted state #56 repaired in the dev copy.
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, created_by)
  VALUES (v_e6, v_g, 'Drifted dinner', 10.00, 'USD', v_u1, v_u1) ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.expense_splits (expense_id, user_id, amount)
  VALUES (v_e6, v_u2, 9.99) ON CONFLICT DO NOTHING;
  SET LOCAL session_replication_role = origin;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_u1, 'role','authenticated')::text, true);

  SELECT COALESCE(SUM(net_balance), 0) INTO v_net FROM public.group_balances(v_g) WHERE currency = 'USD';
  IF v_net = 0 THEN
    RAISE EXCEPTION 'FAILED: a group whose splits do not sum to the amount still summed to zero, so this test is not pinning what it claims';
  END IF;
  IF v_net <> 0.01 THEN
    RAISE EXCEPTION 'FAILED: the drift showed up as % rather than the one cent the fixture creates', v_net;
  END IF;
END $$;

-- ─── the readers use the definition, and only one bucket ───────────────────────────────────────
--
-- `get_group_balances` and `get_dashboard_data` keep their old shape, so they can only show the group's
-- own currency. What this block proves is that they show that bucket and nothing else: on the
-- two-currency group above, u1 is +100 USD and -50 EUR, so a reader that summed across currencies
-- would report 50.

DO $$
DECLARE
  v_g uuid := 'b3000000-0000-4000-8000-0000000000a2';
  v_u1 uuid := 'b3000000-0000-4000-8000-000000000001';
  v_u3 uuid := 'b3000000-0000-4000-8000-000000000003';
  v_net numeric;
  v_rows bigint;
  v_json json;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_u1, 'role','authenticated')::text, true);

  SELECT net_balance INTO v_net FROM public.get_group_balances(v_g) WHERE user_id = v_u1;
  IF v_net IS NULL THEN
    RAISE EXCEPTION 'FAILED: get_group_balances lost the caller entirely';
  END IF;
  IF v_net <> 100.00 THEN
    RAISE EXCEPTION 'FAILED: get_group_balances reports %, expected the USD bucket only (100.00), not a sum across currencies', v_net;
  END IF;

  -- One row per member, not one per bucket.
  SELECT count(*) INTO v_rows FROM public.get_group_balances(v_g) WHERE user_id = v_u1;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'FAILED: get_group_balances returned % rows for one member, expected 1', v_rows;
  END IF;

  -- The dashboard agrees with the same bucket.
  v_json := public.get_dashboard_data();
  IF (SELECT count(*) FROM json_array_elements(v_json->'groups') e
      WHERE (e->>'group_id')::uuid = v_g) <> 1 THEN
    RAISE EXCEPTION 'FAILED: the dashboard does not list the group once';
  END IF;
  IF (SELECT (e->>'net_balance')::numeric FROM json_array_elements(v_json->'groups') e
      WHERE (e->>'group_id')::uuid = v_g) <> 100.00 THEN
    RAISE EXCEPTION 'FAILED: the dashboard net is %, expected 100.00 from the USD bucket',
      (SELECT (e->>'net_balance')::numeric FROM json_array_elements(v_json->'groups') e
       WHERE (e->>'group_id')::uuid = v_g);
  END IF;

  -- get_group_details carries the same rows, because it calls the same reader.
  v_json := public.get_group_details(v_g);
  IF (SELECT count(*) FROM json_array_elements(v_json->'balances') e
      WHERE (e->>'user_id')::uuid = v_u1) <> 1 THEN
    RAISE EXCEPTION 'FAILED: get_group_details does not carry the caller''s balance row exactly once';
  END IF;
  IF (SELECT (e->>'net_balance')::numeric FROM json_array_elements(v_json->'balances') e
      WHERE (e->>'user_id')::uuid = v_u1) <> 100.00 THEN
    RAISE EXCEPTION 'FAILED: get_group_details net disagrees with get_group_balances';
  END IF;

  -- A non-member still gets no rows rather than an error, which is the behaviour the app already has.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_u3, 'role','authenticated')::text, true);
  SELECT count(*) INTO v_rows FROM public.get_group_balances(v_g);
  IF v_rows <> 0 THEN
    RAISE EXCEPTION 'FAILED: a non-member read % balance row(s)', v_rows;
  END IF;
END $$;

-- ─── the additive fields, and the participants that used to vanish ─────────────────────────────
--
-- `get_dashboard_data` gains `other_currency_balances` and `get_group_details` gains
-- `balances_by_currency`. Both are additive: the fields the app already reads are unchanged.
--
-- This block also pins the participants the old computation dropped. A member who has been removed
-- from `group_members` but still owns a split is the #90 case: their debt used to disappear from the
-- group's balances. A member with no profile cannot exist while `group_members.user_id` references
-- `profiles` with ON DELETE CASCADE, so the third case here is the real one - a profile with no
-- display name, which must fall back to the username rather than render as NULL.

DO $$
DECLARE
  v_g uuid := 'b3000000-0000-4000-8000-0000000000a2';
  v_g1 uuid := 'b3000000-0000-4000-8000-0000000000a1';
  v_u1 uuid := 'b3000000-0000-4000-8000-000000000001';
  v_u5 uuid := 'b3000000-0000-4000-8000-000000000005';
  v_u6 uuid := 'b3000000-0000-4000-8000-000000000006';
  v_e7 uuid := 'b3000000-0000-4000-8000-0000000000e7';
  v_json json;
  v_net numeric;
  v_name text;
BEGIN
  -- A member who leaves with a split behind: u5 joins the USD-only group, takes a split, then their
  -- membership row is removed.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_u5, 'gb_u5@example.test', '{"username":"gb_user_five"}') ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.group_members (group_id, user_id, role)
  VALUES (v_g1, v_u5, 'member') ON CONFLICT DO NOTHING;

  INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, created_by)
  VALUES (v_e7, v_g1, 'Departed dinner', 40.00, 'USD', v_u1, v_u1) ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.expense_splits (expense_id, user_id, amount)
  VALUES (v_e7, v_u5, 40.00) ON CONFLICT DO NOTHING;

  DELETE FROM public.group_members WHERE group_id = v_g1 AND user_id = v_u5;

  -- A member whose profile has no display name: the definition must fall back to the username.
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (v_u6, 'gb_u6@example.test', '{"username":"gb_user_six"}') ON CONFLICT (id) DO NOTHING;
  UPDATE public.profiles SET display_name = NULL WHERE id = v_u6;
  INSERT INTO public.group_members (group_id, user_id, role)
  VALUES (v_g1, v_u6, 'member') ON CONFLICT DO NOTHING;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_u1, 'role','authenticated')::text, true);

  -- The departed member still carries their debt.
  SELECT net_balance INTO v_net FROM public.group_balances(v_g1) WHERE user_id = v_u5;
  IF v_net IS NULL THEN
    RAISE EXCEPTION 'FAILED: a member removed from the group vanished from its balances (#90)';
  END IF;
  IF v_net <> -40.00 THEN
    RAISE EXCEPTION 'FAILED: the departed member net is %, expected -40.00', v_net;
  END IF;

  -- And the group still sums to zero with them in it.
  SELECT COALESCE(SUM(net_balance), 0) INTO v_net FROM public.group_balances(v_g1);
  IF v_net <> 0 THEN
    RAISE EXCEPTION 'FAILED: the group no longer sums to zero once a departed member is counted, it sums to %', v_net;
  END IF;

  -- The no-display-name member renders as their username, not NULL.
  SELECT display_name INTO v_name FROM public.group_balances(v_g1) WHERE user_id = v_u6;
  IF v_name IS NULL OR v_name = '' THEN
    RAISE EXCEPTION 'FAILED: a member with no display name rendered as %', COALESCE(v_name, 'NULL');
  END IF;

  -- get_group_details now carries every currency for the group, and the old field is untouched.
  v_json := public.get_group_details(v_g);
  IF (SELECT count(*) FROM json_array_elements(v_json->'balances_by_currency') e
      WHERE (e->>'user_id')::uuid = v_u1) <> 2 THEN
    RAISE EXCEPTION 'FAILED: balances_by_currency does not carry both of the caller''s buckets';
  END IF;
  IF (SELECT (e->>'net_balance')::numeric FROM json_array_elements(v_json->'balances_by_currency') e
      WHERE (e->>'user_id')::uuid = v_u1 AND e->>'currency' = 'EUR') <> -50.00 THEN
    RAISE EXCEPTION 'FAILED: the EUR row in balances_by_currency is not -50.00';
  END IF;

  -- The dashboard reports the other buckets beside the net, and none for a single-currency group.
  v_json := public.get_dashboard_data();
  IF json_array_length((SELECT e->'other_currency_balances' FROM json_array_elements(v_json->'groups') e
                        WHERE (e->>'group_id')::uuid = v_g)) <> 1 THEN
    RAISE EXCEPTION 'FAILED: other_currency_balances does not carry the one non-current bucket';
  END IF;
  IF (SELECT (b->>'net_balance')::numeric FROM json_array_elements(v_json->'groups') e,
             json_array_elements(e->'other_currency_balances') b
      WHERE (e->>'group_id')::uuid = v_g AND b->>'currency' = 'EUR') <> -50.00 THEN
    RAISE EXCEPTION 'FAILED: the EUR entry in other_currency_balances is not -50.00';
  END IF;
  IF json_array_length((SELECT e->'other_currency_balances' FROM json_array_elements(v_json->'groups') e
                        WHERE (e->>'group_id')::uuid = v_g1)) <> 0 THEN
    RAISE EXCEPTION 'FAILED: a single-currency group reported other-currency balances';
  END IF;
END $$;

ROLLBACK;
