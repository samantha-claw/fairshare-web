-- [DB] Behavioural tests for the single-expense ceiling and the settlement decimals rule.
--
-- Four things have to be true, and each one is asserted against the thing that enforces it rather than
-- against the other assertion:
--
--   1. An expense of exactly 1,000,000 is accepted - a cap that refuses its own bound is a bug.
--   2. An expense of 1,000,000.0001 is refused twice over: by the RPC with a sentence the user reads,
--      and by `expenses_amount_cap` when the RPC is bypassed. The second half runs as the table owner,
--      because `authenticated` has no INSERT grant on `expenses` at all (the grant and the missing
--      policy are the reason the RPC is the only client path) - so the direct insert is what a future
--      RPC or a psql session would do, and the CHECK is what has to stop it.
--   3. A three-decimal BHD settlement is accepted, which is the case the old `round(_amount, 2)` rule
--      refused while `settlements_amount_scale` would have allowed it.
--   4. A four-decimal BHD settlement is refused, so the fix is an exponent and not "any decimals".
--
-- The whole file runs inside one transaction and rolls back, so it leaves nothing behind.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/expense_amount_cap.sql
--
-- CI runs every file in supabase/tests on each PR, in the Migrations job.

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', 'd1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1'),  -- the caller, owes in the BHD group
  ('u2', 'd2d2d2d2-d2d2-4d2d-8d2d-d2d2d2d2d2d2'),  -- the other member, is owed
  ('g_usd', 'e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1'),
  ('g_bhd', 'e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2');

DELETE FROM public.activity_log WHERE group_id IN (SELECT v FROM t_ids WHERE k LIKE 'g\_%');
DELETE FROM public.settlements WHERE group_id IN (SELECT v FROM t_ids WHERE k LIKE 'g\_%');
DELETE FROM public.expense_splits WHERE expense_id IN (SELECT id FROM public.expenses WHERE group_id IN (SELECT v FROM t_ids WHERE k LIKE 'g\_%'));
DELETE FROM public.expenses WHERE group_id IN (SELECT v FROM t_ids WHERE k LIKE 'g\_%');
DELETE FROM public.group_members WHERE user_id IN (SELECT v FROM t_ids WHERE k LIKE 'u\_%') OR group_id IN (SELECT v FROM t_ids WHERE k LIKE 'g\_%');
DELETE FROM public.groups WHERE id IN (SELECT v FROM t_ids WHERE k LIKE 'g\_%');
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k LIKE 'u\_%');
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k LIKE 'u\_%');

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'cap_u1@example.test', '{"username":"cap_u1"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'cap_u2@example.test', '{"username":"cap_u2"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'cap_u1', 'Caller'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'cap_u2', 'Other')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.groups (id, name, currency, owner_id)
VALUES ((SELECT v FROM t_ids WHERE k='g_usd'), 'Cap USD', 'USD', (SELECT v FROM t_ids WHERE k='u1')),
       ((SELECT v FROM t_ids WHERE k='g_bhd'), 'Cap BHD', 'BHD', (SELECT v FROM t_ids WHERE k='u1'))
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g_usd'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g_usd'), (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g_bhd'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g_bhd'), (SELECT v FROM t_ids WHERE k='u2'), 'member')
ON CONFLICT DO NOTHING;

-- The BHD group's only expense: 1.000 BHD paid by u2, split 0.400 / 0.600, so u1 owes 0.400 BHD and a
-- settlement from u1 to u2 is legal. BHD's exponent is 3, which is the whole point of cases 3 and 4.
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
VALUES ('f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1', (SELECT v FROM t_ids WHERE k='g_bhd'), 'Hotel', 1.000, 'BHD',
        (SELECT v FROM t_ids WHERE k='u2'), 'equal', (SELECT v FROM t_ids WHERE k='u2'), current_date)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ('f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1', (SELECT v FROM t_ids WHERE k='u1'), 0.400),
       ('f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1', (SELECT v FROM t_ids WHERE k='u2'), 0.600);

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

CREATE FUNCTION pg_temp.add_expense(p_group uuid, p_amount numeric) RETURNS text
LANGUAGE sql AS $$
  SELECT format($q$SELECT public.add_expense_custom_split(%L, 'Capped', %s,
    jsonb_build_array(
      jsonb_build_object('user_id', %L, 'amount', %s),
      jsonb_build_object('user_id', %L, 'amount', %s)
    ), 'equal', %L, 'other')$q$,
    p_group, p_amount,
    (SELECT v FROM t_ids WHERE k='u1'), p_amount / 2,
    (SELECT v FROM t_ids WHERE k='u2'), p_amount / 2,
    (SELECT v FROM t_ids WHERE k='u1'));
$$;

-- Assertions --------------------------------------------------------------------------------------
-- 1. The bound itself is accepted.
SELECT pg_temp.check(
  pg_temp.attempt('authenticated', (SELECT v FROM t_ids WHERE k='u1'),
    pg_temp.add_expense((SELECT v FROM t_ids WHERE k='g_usd'), 1000000)) = 'ok',
  'an expense of exactly 1,000,000 is accepted');

SELECT pg_temp.check(
  (SELECT count(*) FROM public.expenses WHERE group_id = (SELECT v FROM t_ids WHERE k='g_usd') AND amount = 1000000) = 1,
  'and the row is there, at the bound rather than rounded to it');

-- 2a. One unit above it is refused by the RPC, with the sentence the caller reads.
SELECT pg_temp.check(
  pg_temp.attempt('authenticated', (SELECT v FROM t_ids WHERE k='u1'),
    pg_temp.add_expense((SELECT v FROM t_ids WHERE k='g_usd'), 1000000.0001))
    LIKE '%|Expense amount cannot be more than 1,000,000',
  'the RPC refuses 1,000,000.0001 with its own sentence');

-- 2b. And the CHECK refuses it when the RPC is bypassed. As the table owner: `authenticated` holds no
-- INSERT grant on `expenses`, so this is the path a future RPC or a psql session would take.
SELECT pg_temp.check(
  pg_temp.attempt('postgres', NULL, format($q$
    INSERT INTO public.expenses (group_id, name, amount, currency, paid_by, split_type, created_by)
    VALUES (%L, 'Direct', 1000000.0001, 'USD', %L, 'equal', %L)$q$,
    (SELECT v FROM t_ids WHERE k='g_usd'),
    (SELECT v FROM t_ids WHERE k='u1'),
    (SELECT v FROM t_ids WHERE k='u1'))) LIKE '23514|%expenses_amount_cap%',
  'the CHECK refuses 1,000,000.0001 on a direct insert, by name');

-- 3. A three-decimal BHD settlement is accepted. BHD's exponent is 3; the old rule was two decimals.
SELECT pg_temp.check(public.currency_exponent('BHD') = 3, 'the fixture currency really has three decimals');

SELECT pg_temp.check(
  pg_temp.attempt('authenticated', (SELECT v FROM t_ids WHERE k='u1'),
    format($q$SELECT public.create_settlement(%L, %L, 0.123)$q$,
      (SELECT v FROM t_ids WHERE k='g_bhd'), (SELECT v FROM t_ids WHERE k='u2'))) = 'ok',
  'a three-decimal BHD settlement is accepted');

-- 4. Four decimals are refused, with the exponent named.
SELECT pg_temp.check(
  pg_temp.attempt('authenticated', (SELECT v FROM t_ids WHERE k='u1'),
    format($q$SELECT public.create_settlement(%L, %L, 0.1234)$q$,
      (SELECT v FROM t_ids WHERE k='g_bhd'), (SELECT v FROM t_ids WHERE k='u2')))
    LIKE '%|The amount cannot have more than 3 decimals in BHD',
  'a four-decimal BHD settlement is refused, naming the exponent and the currency');

-- And a two-decimal currency still refuses three decimals, naming its own exponent - which is what
-- makes this the currency's rule rather than a widening for everyone. The decimals check runs before the
-- debt checks, so this fires even though u1 is the payer in this group.
SELECT pg_temp.check(
  pg_temp.attempt('authenticated', (SELECT v FROM t_ids WHERE k='u1'),
    format($q$SELECT public.create_settlement(%L, %L, 0.005)$q$,
      (SELECT v FROM t_ids WHERE k='g_usd'), (SELECT v FROM t_ids WHERE k='u2')))
    LIKE '%|The amount cannot have more than 2 decimals in USD',
  'a three-decimal amount in a two-decimal currency is refused with that currency''s exponent');

ROLLBACK;
