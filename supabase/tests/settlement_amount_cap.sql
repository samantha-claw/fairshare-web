-- [DB] Behavioural tests for the settlement ceiling: 10,000,000, at the column and in the RPC.
--
-- The ceiling exists for one situation - a debt larger than ten million, which a high-nominal currency
-- reaches while the expense cap stays at 1,000,000 - so the fixture builds exactly that situation and
-- proves the ceiling binds where the debt bound would have allowed the row. Five things have to be true:
--
--   1. The fixture's debt really is above the ceiling (11,000,000), so nothing below is testing a case
--      the debt bound already refuses. Asserted, not assumed.
--   2. A settlement of exactly 10,000,000 is accepted - a bound that refuses its own number is a bug.
--   3. 10,000,001 is refused twice over: by the RPC with the sentence a user reads, and by
--      `settlements_amount_cap` when the RPC is bypassed. The second half runs as the table owner,
--      because `authenticated` has no INSERT grant on `settlements` at all - so a direct insert is what
--      a future RPC or a psql session would do, and the CHECK is what has to stop it.
--   4. When the amount is above the debt *and* above the ceiling, the debt sentence wins - the bound
--      that is tighter and better aimed answers first, and the ceiling is reachable only between itself
--      and the debt.
--   5. The decimals rule still behaves: a three-decimal BHD settlement is accepted. The ceiling
--      migration restores `create_settlement` from the expense-cap migration, and this is the assertion
--      that would fail if that restore lost the decimals fix.
--
-- The whole file runs inside one transaction and rolls back, so it leaves nothing behind.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/settlement_amount_cap.sql
--
-- CI runs every file in supabase/tests on each PR, in the Migrations job.

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1'),  -- the caller, owes 11,000,000 USD in g_usd
  ('u2', 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2'),  -- the other member, is owed
  ('g_usd', 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1'),
  ('g_bhd', 'b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2');

DELETE FROM public.activity_log WHERE group_id IN (SELECT v FROM t_ids WHERE k LIKE 'g\_%');
DELETE FROM public.settlements WHERE group_id IN (SELECT v FROM t_ids WHERE k LIKE 'g\_%');
DELETE FROM public.expense_splits WHERE expense_id IN (SELECT id FROM public.expenses WHERE group_id IN (SELECT v FROM t_ids WHERE k LIKE 'g\_%'));
DELETE FROM public.expenses WHERE group_id IN (SELECT v FROM t_ids WHERE k LIKE 'g\_%');
DELETE FROM public.group_members WHERE user_id IN (SELECT v FROM t_ids WHERE k LIKE 'u\_%') OR group_id IN (SELECT v FROM t_ids WHERE k LIKE 'g\_%');
DELETE FROM public.groups WHERE id IN (SELECT v FROM t_ids WHERE k LIKE 'g\_%');
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k LIKE 'u\_%');
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k LIKE 'u\_%');

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'cap_s1@example.test', '{"username":"cap_s1"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'cap_s2@example.test', '{"username":"cap_s2"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'cap_s1', 'Caller'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'cap_s2', 'Other')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.groups (id, name, currency, owner_id)
VALUES ((SELECT v FROM t_ids WHERE k='g_usd'), 'Ceiling USD', 'USD', (SELECT v FROM t_ids WHERE k='u1')),
       ((SELECT v FROM t_ids WHERE k='g_bhd'), 'Ceiling BHD', 'BHD', (SELECT v FROM t_ids WHERE k='u1'))
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g_usd'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g_usd'), (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g_bhd'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g_bhd'), (SELECT v FROM t_ids WHERE k='u2'), 'member')
ON CONFLICT DO NOTHING;

-- Eleven expenses of exactly 1,000,000 in the USD group, each paid by u2 and carried entirely by u1, so
-- u1's debt is 11,000,000: above the ceiling, and built out of rows the expense cap itself allows. The
-- inserts run as the table owner because this is fixture data, not a client path; the client path is
-- `add_expense_custom_split`, which the expense-cap fixture already covers at its own bound.
DO $$
DECLARE
  v_expense uuid;
  v_n       int;
BEGIN
  FOR v_n IN 1..11 LOOP
    INSERT INTO public.expenses (group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
    VALUES ((SELECT v FROM t_ids WHERE k='g_usd'), 'Ceiling ' || v_n, 1000000, 'USD',
            (SELECT v FROM t_ids WHERE k='u2'), 'equal', (SELECT v FROM t_ids WHERE k='u2'), current_date)
    RETURNING id INTO v_expense;

    INSERT INTO public.expense_splits (expense_id, user_id, amount)
    VALUES (v_expense, (SELECT v FROM t_ids WHERE k='u1'), 1000000),
           (v_expense, (SELECT v FROM t_ids WHERE k='u2'), 0);
  END LOOP;
END $$;

-- The BHD group's expense: 1.000 paid by u2, split 0.400 / 0.600, so u1 owes 0.400 BHD and a settlement
-- is legal there. BHD's exponent is 3, which is what case 5 checks survived the ceiling migration.
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
VALUES ('c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1', (SELECT v FROM t_ids WHERE k='g_bhd'), 'Hotel', 1.000, 'BHD',
        (SELECT v FROM t_ids WHERE k='u2'), 'equal', (SELECT v FROM t_ids WHERE k='u2'), current_date)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ('c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1', (SELECT v FROM t_ids WHERE k='u1'), 0.400),
       ('c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1', (SELECT v FROM t_ids WHERE k='u2'), 0.600);

-- Helpers -----------------------------------------------------------------------------------------
CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  -- IS NOT TRUE, not NOT ok: a NULL result means the assertion could not be evaluated, and NOT NULL is
  -- NULL, so the check would report a pass.
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

-- Runs one statement as the given role and returns 'ok' or "SQLSTATE|message".
CREATE FUNCTION pg_temp.attempt(p_role text, p_uid uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_prev  text := current_setting('role');
  v_state text;
  v_msg   text;
BEGIN
  PERFORM set_config('role', p_role, true);
  IF p_uid IS NULL THEN
    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM set_config('request.jwt.claims', '{}', true);
  ELSE
    PERFORM set_config('request.jwt.claims',
      json_build_object('sub', p_uid, 'role', p_role)::text, true);
    PERFORM set_config('request.jwt.claim.sub', p_uid::text, true);
  END IF;
  BEGIN
    EXECUTE p_sql;
    PERFORM set_config('role', v_prev, true);
    RETURN 'ok';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM set_config('role', v_prev, true);
    RETURN v_state || '|' || v_msg;
  END;
END $$;

-- 1. The debt this fixture is built on is above the ceiling. Without this, every case below could pass
-- on the debt bound alone and the ceiling would be untested against the only situation it exists for.
SELECT pg_temp.check(
  (SELECT COALESCE(SUM(es.amount), 0)
     FROM public.expense_splits es
     JOIN public.expenses e ON e.id = es.expense_id
    WHERE e.group_id = (SELECT v FROM t_ids WHERE k='g_usd')
      AND es.user_id = (SELECT v FROM t_ids WHERE k='u1')) = 11000000,
  'the fixture debt is 11,000,000, which is above the ceiling');

-- 2. The bound itself is accepted, through the RPC.
SELECT pg_temp.check(
  pg_temp.attempt('authenticated', (SELECT v FROM t_ids WHERE k='u1'),
    format($q$SELECT public.create_settlement(%L, %L, 10000000)$q$,
      (SELECT v FROM t_ids WHERE k='g_usd'), (SELECT v FROM t_ids WHERE k='u2'))) = 'ok',
  'a settlement of exactly 10,000,000 is accepted');

SELECT pg_temp.check(
  (SELECT count(*) FROM public.settlements
    WHERE group_id = (SELECT v FROM t_ids WHERE k='g_usd') AND amount = 10000000) = 1,
  'and the row is there, at the bound rather than rounded to it');

-- 3a. One unit above it is refused by the RPC, with the sentence the caller reads.
SELECT pg_temp.check(
  pg_temp.attempt('authenticated', (SELECT v FROM t_ids WHERE k='u1'),
    format($q$SELECT public.create_settlement(%L, %L, 10000001)$q$,
      (SELECT v FROM t_ids WHERE k='g_usd'), (SELECT v FROM t_ids WHERE k='u2')))
    LIKE '%|Settlement amount cannot be more than 10,000,000',
  'the RPC refuses 10,000,001 with its own sentence');

-- 3b. And the CHECK refuses it when the RPC is bypassed. As the table owner: `authenticated` holds no
-- INSERT grant on `settlements`, so this is the path a future RPC or a psql session would take.
SELECT pg_temp.check(
  pg_temp.attempt('postgres', NULL, format($q$
    INSERT INTO public.settlements (group_id, from_user, to_user, amount, currency, notes, status, created_by)
    VALUES (%L, %L, %L, 10000001, 'USD', 'Direct', 'pending', %L)$q$,
    (SELECT v FROM t_ids WHERE k='g_usd'),
    (SELECT v FROM t_ids WHERE k='u1'),
    (SELECT v FROM t_ids WHERE k='u2'),
    (SELECT v FROM t_ids WHERE k='u1'))) LIKE '23514|%settlements_amount_cap%',
  'the CHECK refuses 10,000,001 on a direct insert, by name');

-- 4. Above the debt and above the ceiling: the debt sentence wins, because that bound is tighter and
-- better aimed. 12,000,000 is above the 11,000,000 debt and above the constant.
SELECT pg_temp.check(
  pg_temp.attempt('authenticated', (SELECT v FROM t_ids WHERE k='u1'),
    format($q$SELECT public.create_settlement(%L, %L, 12000000)$q$,
      (SELECT v FROM t_ids WHERE k='g_usd'), (SELECT v FROM t_ids WHERE k='u2')))
    LIKE '%|The amount is more than you owe in this group%',
  'an amount above both the debt and the ceiling gets the debt sentence, not the ceiling one');

-- 5. The decimals rule survives the ceiling migration: BHD's exponent is 3, and a three-decimal
-- settlement is legal. The restored `create_settlement` body is where that rule lives.
SELECT pg_temp.check(public.currency_exponent('BHD') = 3, 'the fixture currency really has three decimals');

SELECT pg_temp.check(
  pg_temp.attempt('authenticated', (SELECT v FROM t_ids WHERE k='u1'),
    format($q$SELECT public.create_settlement(%L, %L, 0.123)$q$,
      (SELECT v FROM t_ids WHERE k='g_bhd'), (SELECT v FROM t_ids WHERE k='u2'))) = 'ok',
  'a three-decimal BHD settlement is still accepted after the ceiling migration');

ROLLBACK;
