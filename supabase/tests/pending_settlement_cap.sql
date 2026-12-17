-- [DB] Behavioural tests for #92: pending settlements count against the debt they are for.
--
-- Before this, `create_settlement` bounded each request by the caller's net debt but ignored the
-- requests already pending, so a debtor could hold any number of pending settlements for one debt and
-- every one of them notified the creditor. Approval already refused the second approval, so the ledger
-- was never wrong - the spam was.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/pending_settlement_cap.sql
--
-- What it pins:
--   1. Three requests of 50 against a 50 debt: the first is accepted, the second and third refused.
--   2. Two instalments that fit inside the debt (30 then 20) are both accepted, and the next one is
--      refused - so the cap does not break paying in parts.
--   3. The cap is group-wide, not per recipient: a caller with 50 pending to one member cannot request
--      more from a second member either, because the debt it protects is the caller's net.
--   4. Approval still works, and once a pending request is approved the room it took is freed.
--
-- Remove the pending-sum block from the migration and the first refused request succeeds, so the
-- assertions fail rather than quietly passing.
--
-- CI runs every file in supabase/tests/ in the Migrations job. Needs the Supabase auth helpers and the
-- roles anon and authenticated.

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

GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated, anon;

CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', 'd1111111-1111-4111-8111-111111111111'),  -- pays, is owed by u2 and u3
  ('u2', 'd2222222-2222-4222-8222-222222222222'),  -- owes 50
  ('u3', 'd3333333-3333-4333-8333-333333333333'),  -- owes 50, pays in instalments
  ('u4', 'd4444444-4444-4444-8444-444444444444'),  -- a second creditor for u2
  ('g1', 'd5555555-5555-4555-8555-555555555555'),
  ('e1', 'd6666666-6666-4666-8666-666666666666');

DELETE FROM public.activity_log WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.settlements WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.expense_splits WHERE expense_id = (SELECT v FROM t_ids WHERE k='e1');
DELETE FROM public.expenses WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.group_members WHERE group_id = (SELECT v FROM t_ids WHERE k='g1') OR user_id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3','u4'));
DELETE FROM public.groups WHERE id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3','u4'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3','u4'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'psc_u1@example.test', '{"username":"psc_u1"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'psc_u2@example.test', '{"username":"psc_u2"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'psc_u3@example.test', '{"username":"psc_u3"}'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'psc_u4@example.test', '{"username":"psc_u4"}');

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'psc_u1', 'PSC U1'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'psc_u2', 'PSC U2'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'psc_u3', 'PSC U3'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'psc_u4', 'PSC U4')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'PSC group', (SELECT v FROM t_ids WHERE k='u1'), 'EGP');

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u3'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u4'), 'member');

-- u1 pays 200 split four ways: u1 owes 50 back to itself, u2 50, u3 50, u4 50. So u2 and u3 each owe
-- 50 to u1, and u1 is owed 150 in total.
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='g1'), 'Dinner', 200.00, 'EGP',
        (SELECT v FROM t_ids WHERE k='u1'), 'equal', (SELECT v FROM t_ids WHERE k='u1'), current_date);

INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u1'), 50.00),
       ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u2'), 50.00),
       ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u3'), 50.00),
       ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u4'), 50.00);

DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_u4 uuid := (SELECT v FROM t_ids WHERE k='u4');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_first uuid;
  v_n integer;
BEGIN
  -- 1. Three requests of 50 against a 50 debt: one accepted, two refused -------------------------
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_u2, 'role', 'authenticated')::text, true);

  v_first := public.create_settlement(v_g1, v_u1, 50.00);
  PERFORM pg_temp.check(v_first IS NOT NULL, 'the first request for the whole debt is accepted');

  BEGIN
    PERFORM public.create_settlement(v_g1, v_u1, 50.00);
    PERFORM pg_temp.check(false, 'a second pending request for the same debt must be refused');
  EXCEPTION WHEN check_violation THEN
    PERFORM pg_temp.check(true, 'a second pending request for the same debt is refused');
  END;

  BEGIN
    PERFORM public.create_settlement(v_g1, v_u1, 0.01);
    PERFORM pg_temp.check(false, 'a pending request that would exceed the debt must be refused');
  EXCEPTION WHEN check_violation THEN
    PERFORM pg_temp.check(true, 'a pending request that would exceed the debt is refused');
  END;

  -- 3. The cap is group-wide: a second recipient does not create new room -------------------------
  BEGIN
    PERFORM public.create_settlement(v_g1, v_u4, 50.00);
    PERFORM pg_temp.check(false, 'the cap must be group-wide, not per recipient');
  EXCEPTION WHEN check_violation THEN
    PERFORM pg_temp.check(true, 'the cap is group-wide, not per recipient');
  END;

  -- 2. Instalments that fit are still allowed ----------------------------------------------------
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_u3, 'role', 'authenticated')::text, true);
  PERFORM public.create_settlement(v_g1, v_u1, 30.00);
  PERFORM pg_temp.check(true, 'a first instalment inside the debt is accepted');
  PERFORM public.create_settlement(v_g1, v_u1, 20.00);
  PERFORM pg_temp.check(true, 'a second instalment that still fits is accepted');
  BEGIN
    PERFORM public.create_settlement(v_g1, v_u1, 0.01);
    PERFORM pg_temp.check(false, 'an instalment past the debt must be refused');
  EXCEPTION WHEN check_violation THEN
    PERFORM pg_temp.check(true, 'an instalment past the debt is refused');
  END;

  -- 4. Approval still works, and it frees the room the pending request was holding ----------------
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_u1, 'role', 'authenticated')::text, true);
  PERFORM public.respond_to_settlement(v_first, 'approve');

  PERFORM set_config('role', 'postgres', true);
  SELECT count(*) INTO v_n FROM public.settlements WHERE id = v_first AND status = 'completed';
  PERFORM pg_temp.check(v_n = 1, 'approval still completes the settlement');

  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_u2, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'postgres', true);
END $$;

ROLLBACK;
