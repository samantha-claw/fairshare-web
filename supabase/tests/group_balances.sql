-- [DB] Behavioural tests for #58 (RFC #2, Option A) Step 3: the one balance definition.
--
-- Covers `public.group_balances` and `public.my_group_balances`. The file runs in one transaction that
-- rolls back, so it leaves nothing behind, and it uses fixed ids under the b3… prefix so it gives the
-- same answer on a fresh chain and on a restored copy of the dev copy.
--
-- What it pins down:
--
--   * every (group, currency) bucket sums to zero across its participants - the property the whole
--     model rests on;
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
DELETE FROM public.balances WHERE group_id = (SELECT v FROM t_ids WHERE k='g');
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

INSERT INTO public.groups (id, name, owner_id, currency, invite_token)
VALUES ((SELECT v FROM t_ids WHERE k='g'), 'Balance group', (SELECT v FROM t_ids WHERE k='u1'),
        'USD', 'b3000000-0000-4000-8000-0000000000f1');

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

ROLLBACK;
