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
--   4. The refusal carries its own SQLSTATE, P0092, and the pending and room numbers in DETAIL, so the
--      app can map a code instead of matching prose.
--   5. Approval still works, and a rejected request returns the room it was holding - the cap counts
--      pending rows, so a row that leaves `pending` stops counting.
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
  v_second uuid;
  v_detail text;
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
  EXCEPTION WHEN SQLSTATE 'P0092' THEN
    PERFORM pg_temp.check(true, 'a second pending request for the same debt is refused with P0092');
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
    PERFORM pg_temp.check(v_detail LIKE '%pending=50.00%',
      format('and DETAIL carries the pending total, found %L', v_detail));
    PERFORM pg_temp.check(v_detail LIKE '%room=0.00%',
      format('and DETAIL carries the room left, found %L', v_detail));
    PERFORM pg_temp.check(v_detail LIKE '%currency=EGP%',
      format('and DETAIL carries the currency, found %L', v_detail));
  END;

  BEGIN
    PERFORM public.create_settlement(v_g1, v_u1, 0.01);
    PERFORM pg_temp.check(false, 'a pending request that would exceed the debt must be refused');
  EXCEPTION WHEN SQLSTATE 'P0092' THEN
    PERFORM pg_temp.check(true, 'a pending request that would exceed the debt is refused with P0092');
  END;

  -- 3. The cap is group-wide: a second recipient does not create new room -------------------------
  BEGIN
    PERFORM public.create_settlement(v_g1, v_u4, 50.00);
    PERFORM pg_temp.check(false, 'the cap must be group-wide, not per recipient');
  EXCEPTION WHEN SQLSTATE 'P0092' THEN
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
  EXCEPTION WHEN SQLSTATE 'P0092' THEN
    PERFORM pg_temp.check(true, 'an instalment past the debt is refused with P0092');
  END;

  -- 4. Approval still works, and it frees the room the pending request was holding ----------------
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_u1, 'role', 'authenticated')::text, true);
  PERFORM public.respond_to_settlement(v_first, 'approve');

  PERFORM set_config('role', 'postgres', true);
  SELECT count(*) INTO v_n FROM public.settlements WHERE id = v_first AND status = 'completed';
  PERFORM pg_temp.check(v_n = 1, 'approval still completes the settlement');

  -- 5. A rejected request stops counting, so the room it held comes back. The cap sums rows in
  -- `pending`; rejection moves the row out of that status without touching the debt, so the room the
  -- request was holding is returned.
  PERFORM set_config('role', 'postgres', true);
  v_second := (SELECT id FROM public.settlements
               WHERE group_id = v_g1 AND from_user = v_u3 AND amount = 20.00 AND status = 'pending'
               ORDER BY created_at DESC LIMIT 1);
  PERFORM pg_temp.check(v_second IS NOT NULL, 'the second instalment is still pending before the reject');

  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_u1, 'role', 'authenticated')::text, true);
  PERFORM public.respond_to_settlement(v_second, 'reject');

  PERFORM set_config('role', 'postgres', true);
  PERFORM pg_temp.check(
    (SELECT status FROM public.settlements WHERE id = v_second) <> 'pending',
    'rejecting a pending request moves it out of pending');

  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_u3, 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.create_settlement(v_g1, v_u1, 20.00);
    PERFORM pg_temp.check(true, 'the room the rejected request held is available again');
  EXCEPTION WHEN SQLSTATE 'P0092' THEN
    PERFORM pg_temp.check(false, 'the room the rejected request held is available again');
  END;

  PERFORM set_config('role', 'postgres', true);
END $$;

-- 6. The room in DETAIL is clamped at zero ---------------------------------------------------------
-- The pending total can end up larger than the debt after the fact: a request is accepted while it
-- fits, and then the debt shrinks under it - a payment, a correction, another expense. The message
-- must then say "0 more", not "-20 more", which is why the room is GREATEST(-v_net - v_pending, 0).
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_e2 uuid := 'd7777777-7777-4777-8777-777777777777';
  v_e3 uuid := 'd8888888-8888-4888-8888-888888888888';
  v_detail text;
BEGIN
  -- u2 owes 30 more (u1 paid), and requests all of it.
  PERFORM set_config('role', 'postgres', true);
  INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
  VALUES (v_e2, v_g1, 'Taxi', 30.00, 'EGP', v_u1, 'equal', v_u1, current_date);
  INSERT INTO public.expense_splits (expense_id, user_id, amount) VALUES (v_e2, v_u2, 30.00);

  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_u2, 'role', 'authenticated')::text, true);
  PERFORM public.create_settlement(v_g1, v_u1, 30.00);

  -- u2 pays 20 for u1, so the debt drops to 10 while 30 is still pending: room is now -20.
  PERFORM set_config('role', 'postgres', true);
  INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
  VALUES (v_e3, v_g1, 'Coffee', 20.00, 'EGP', v_u2, 'equal', v_u2, current_date);
  INSERT INTO public.expense_splits (expense_id, user_id, amount) VALUES (v_e3, v_u1, 20.00);

  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_u2, 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.create_settlement(v_g1, v_u1, 0.01);
    PERFORM pg_temp.check(false, 'a request against an over-held debt must be refused');
  EXCEPTION WHEN SQLSTATE 'P0092' THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
    PERFORM pg_temp.check(v_detail LIKE '%pending=30.00%',
      format('the pending total is still reported, found %L', v_detail));
    PERFORM pg_temp.check(v_detail LIKE '%room=0.00%',
      format('and the room is clamped at zero, not a negative, found %L', v_detail));
  END;

  PERFORM set_config('role', 'postgres', true);
END $$;

ROLLBACK;
