-- [DB] #229: leave_group asks group_balances, and the two cannot disagree.
--
-- The migration replaces leave_group's inline balance arithmetic with a call to
-- public.group_balances(_group_id). These assertions test the consequence rather than the text of the
-- function: the refusal a member gets must name the same bucket `group_balances` reports for them, the
-- allowance must follow the same numbers, and the multi-currency case must not drift back to crediting
-- a settlement to the group's current currency.
--
-- Two kinds of assertion, and the difference between them is worth stating plainly:
--
--   * Blocks 1-7 pin behaviour. They pass against the inline copy as well as the folded one, because
--     the two agree today - 20261212150000 already fixed the settlement-currency drift by hand. They
--     exist so that a future change to either side is caught by the shared rule's own numbers, not so
--     that they discriminate between the two implementations.
--   * Block 8 is the one that bites on a re-inline. It asserts, on the function's own source, that
--     leave_group asks group_balances and does not carry the settlement arithmetic itself. Applying
--     the rollback restores the inline copy and that block fails; nothing else in the file does.
--
-- Block 3 is the case the arithmetic has to keep getting right: the group changes currency after a
-- settlement is stamped, which is the state 20261212150000 was written for.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/leave_group_shared_rule.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job. The whole file runs inside one
-- transaction and rolls back, so it leaves nothing behind.

\set ON_ERROR_STOP on
BEGIN;

-- Fixtures ----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', 'a1111111-1111-1111-1111-111111111111'),  -- owner of g1 and g2
  ('u2', 'a2222222-2222-2222-2222-222222222222'),  -- member of g1 and g2, the subject
  ('u3', 'a3333333-3333-3333-3333-333333333333'),  -- in no group at all
  ('g1', 'b1111111-1111-1111-1111-111111111111'),  -- USD group, EUR expense
  ('g2', 'b2222222-2222-2222-2222-222222222222'),  -- USD group, two non-zero buckets for u2
  ('e1', 'c1111111-1111-1111-1111-111111111111'),  -- g1: 30.00 EUR paid by u1
  ('e2', 'c2222222-2222-2222-2222-222222222222'),  -- g2: 20.00 USD paid by u1
  ('e3', 'c3333333-3333-3333-3333-333333333333'),  -- g2: 25.00 EUR paid by u2
  ('s1', 'd1111111-1111-1111-1111-111111111111');  -- g1: 15.00 EUR u2 -> u1, completed

DELETE FROM public.activity_log WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2'));
DELETE FROM public.settlements WHERE id IN (SELECT v FROM t_ids WHERE k='s1');
DELETE FROM public.expense_splits WHERE expense_id IN (SELECT v FROM t_ids WHERE k IN ('e1','e2','e3'))
   OR expense_id = 'c4444444-4444-4444-4444-444444444444';
DELETE FROM public.expenses WHERE id IN (SELECT v FROM t_ids WHERE k IN ('e1','e2','e3'))
   OR id = 'c4444444-4444-4444-4444-444444444444';
DELETE FROM public.group_members WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2'));
DELETE FROM public.groups WHERE id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2'));
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'u1@example.test', '{"username":"shared_u1"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'u2@example.test', '{"username":"shared_u2"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'u3@example.test', '{"username":"shared_u3"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'shared_u1', 'Shared U1'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'shared_u2', 'Shared U2'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'shared_u3', 'Shared U3')
ON CONFLICT (id) DO NOTHING;

-- Both groups are USD. The money in g1 is entirely EUR on purpose.
INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Shared rule g1', (SELECT v FROM t_ids WHERE k='u1'),
        'EUR'),
       ((SELECT v FROM t_ids WHERE k='g2'), 'Shared rule g2', (SELECT v FROM t_ids WHERE k='u1'),
        'EUR')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u2'), 'member')
ON CONFLICT DO NOTHING;

INSERT INTO public.expenses (id, group_id, paid_by, created_by, name, amount, split_type, category, currency)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='g1'),
        (SELECT v FROM t_ids WHERE k='u1'), (SELECT v FROM t_ids WHERE k='u1'),
        'Hotel', 30.00, 'exact', 'travel', 'EUR'),
       ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='g2'),
        (SELECT v FROM t_ids WHERE k='u1'), (SELECT v FROM t_ids WHERE k='u1'),
        'Fuel', 20.00, 'exact', 'transport', 'EUR'),
       ((SELECT v FROM t_ids WHERE k='e3'), (SELECT v FROM t_ids WHERE k='g2'),
        (SELECT v FROM t_ids WHERE k='u2'), (SELECT v FROM t_ids WHERE k='u2'),
        'Train', 25.00, 'exact', 'transport', 'EUR')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u1'), 15.00),
       ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u2'), 15.00),
       ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='u1'), 10.00),
       ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='u2'), 10.00),
       ((SELECT v FROM t_ids WHERE k='e3'), (SELECT v FROM t_ids WHERE k='u1'), 12.50),
       ((SELECT v FROM t_ids WHERE k='e3'), (SELECT v FROM t_ids WHERE k='u2'), 12.50)
ON CONFLICT DO NOTHING;

-- Helpers -----------------------------------------------------------------------------------------
CREATE FUNCTION pg_temp.call_as(p_role text, p_uid uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_prev  text := current_setting('role');
  v_state text;
BEGIN
  PERFORM set_config('role', p_role, true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', p_role)::text, true);
  BEGIN
    EXECUTE p_sql;
    v_state := 'ok';
  EXCEPTION WHEN OTHERS THEN
    v_state := SQLSTATE || '|' || SQLERRM;
  END;
  PERFORM set_config('role', v_prev, true);
  RETURN v_state;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.call_as(text, uuid, text) TO authenticated, anon;

CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated, anon;

-- The non-zero currencies group_balances reports for one user, read as the owner of the group so the
-- function's own membership guard is satisfied.
CREATE FUNCTION pg_temp.nonzero_buckets(p_group uuid, p_user uuid) RETURNS text[]
LANGUAGE plpgsql AS $$
DECLARE
  v_prev text := current_setting('request.jwt.claims', true);
  v_out  text[];
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object(
    'sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  SELECT array_agg(gb.currency ORDER BY gb.currency) INTO v_out
  FROM public.group_balances(p_group) gb
  WHERE gb.user_id = p_user AND gb.net_balance <> 0;
  PERFORM set_config('request.jwt.claims', COALESCE(v_prev, '{}'), true);
  RETURN COALESCE(v_out, ARRAY[]::text[]);
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.nonzero_buckets(uuid, uuid) TO authenticated, anon;

CREATE FUNCTION pg_temp.is_active(p_group uuid, p_user uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = p_group AND user_id = p_user AND left_at IS NULL
  );
$$;
GRANT EXECUTE ON FUNCTION pg_temp.is_active(uuid, uuid) TO authenticated, anon;

-- 1. A member with a non-zero bucket is refused, and the refusal names what group_balances shows -----
DO $$
DECLARE
  v_g1   uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u2   uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_b    text[];
  v_r    text;
BEGIN
  v_b := pg_temp.nonzero_buckets(v_g1, v_u2);
  PERFORM pg_temp.check(v_b = ARRAY['EUR']::text[],
    'group_balances reports exactly one non-zero bucket for u2, and it is EUR (got ' || v_b::text || ')');

  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.leave_group(%L)', v_g1));
  PERFORM pg_temp.check(v_r = '23514|Your balance in this group is not settled: -15.00 EUR',
    'leave_group refuses with the shared rule''s number and currency (' || v_r || ')');
  PERFORM pg_temp.check(pg_temp.is_active(v_g1, v_u2), 'and u2 is still an active member');
END $$;

-- 2. Parity, computed rather than hard-coded: whatever currency group_balances names is the one the
--    refusal names. This is the assertion that fails if the two ever disagree, whatever the reason.
DO $$
DECLARE
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_b  text[];
  v_r  text;
BEGIN
  v_b := pg_temp.nonzero_buckets(v_g1, v_u2);
  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.leave_group(%L)', v_g1));
  PERFORM pg_temp.check(
    v_r LIKE '23514|% ' || v_b[1],
    'the refusal names a currency group_balances also reports (' || v_r || ' vs ' || v_b::text || ')');
END $$;

-- 3. The case that bites: EUR expense, EUR settlement, group currency USD. u2 is square, so the leave
--    must succeed. An inline copy that credits settlements to the group currency refuses here.
DO $$
DECLARE
  v_g1   uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_u2   uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_b    text[];
  v_r    text;
  v_left timestamptz;
BEGIN
  -- The settlement is recorded while the group is still in EUR, because a settlement must be in the
  -- group's currency at insert time. The group then changes currency, which is the state this case is
  -- about: the settlement stays in EUR, the group is now USD.
  INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, currency, created_by, status)
  VALUES ((SELECT v FROM t_ids WHERE k='s1'), v_g1, v_u2, (SELECT v FROM t_ids WHERE k='u1'),
          15.00, 'EUR', v_u2, 'completed')
  ON CONFLICT (id) DO UPDATE SET status = 'completed';

  -- #435: the product cannot make this change once money exists; the fixture builds the state with the
  -- documented repair switch.
  PERFORM set_config('fairshare.allow_group_currency_change', 'on', true);
  UPDATE public.groups SET currency = 'USD' WHERE id = v_g1;
  PERFORM set_config('fairshare.allow_group_currency_change', 'off', true);

  v_b := pg_temp.nonzero_buckets(v_g1, v_u2);
  PERFORM pg_temp.check(v_b = ARRAY[]::text[],
    'after the EUR settlement u2 has no non-zero bucket, though the group is USD (got ' || v_b::text || ')');

  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.leave_group(%L)', v_g1));
  PERFORM pg_temp.check(v_r = 'ok', 'so the leave is allowed (' || v_r || ')');

  SELECT left_at INTO v_left FROM public.group_members WHERE group_id = v_g1 AND user_id = v_u2;
  PERFORM pg_temp.check(v_left IS NOT NULL, 'and left_at records the leave');
  PERFORM pg_temp.check(NOT pg_temp.is_active(v_g1, v_u2), 'and u2 is no longer an active member');
END $$;

-- 4. Two non-zero buckets: the currency named is the first in alphabetical order, every time ---------
DO $$
DECLARE
  v_g2 uuid := (SELECT v FROM t_ids WHERE k='g2');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_b  text[];
  v_r  text;
  i    integer;
BEGIN
  -- The same shape as block 3, from the other direction: the group changes currency, so one member
  -- ends up with a bucket in each. Expenses are stamped in the group's currency at insert time, so the
  -- USD expense is recorded after the change.
  PERFORM set_config('fairshare.allow_group_currency_change', 'on', true);
  UPDATE public.groups SET currency = 'USD' WHERE id = v_g2;
  PERFORM set_config('fairshare.allow_group_currency_change', 'off', true);
  INSERT INTO public.expenses (id, group_id, paid_by, created_by, name, amount, split_type, category, currency)
  VALUES ('c4444444-4444-4444-4444-444444444444', v_g2, (SELECT v FROM t_ids WHERE k='u1'),
          (SELECT v FROM t_ids WHERE k='u1'), 'Parking', 20.00, 'exact', 'transport', 'USD')
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.expense_splits (expense_id, user_id, amount)
  VALUES ('c4444444-4444-4444-4444-444444444444', (SELECT v FROM t_ids WHERE k='u1'), 10.00),
         ('c4444444-4444-4444-4444-444444444444', (SELECT v FROM t_ids WHERE k='u2'), 10.00)
  ON CONFLICT DO NOTHING;

  v_b := pg_temp.nonzero_buckets(v_g2, v_u2);
  PERFORM pg_temp.check(v_b = ARRAY['EUR','USD']::text[],
    'u2 has two non-zero buckets in g2: EUR owed to them, USD owed by them (got ' || v_b::text || ')');

  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.leave_group(%L)', v_g2));
  PERFORM pg_temp.check(v_r LIKE '23514|Your balance in this group is not settled: 2.50 EUR',
    'the refusal names EUR, the first bucket alphabetically (' || v_r || ')');

  FOR i IN 1..4 LOOP
    PERFORM pg_temp.check(
      pg_temp.call_as('authenticated', v_u2, format('SELECT public.leave_group(%L)', v_g2))
        LIKE '23514|% EUR',
      'repeat ' || i || ': the same currency is named again');
  END LOOP;

  -- The repetitions above are a sanity check, not the pin: on a fixture this small the planner returns
  -- EUR first whether or not the ORDER BY is there, so they pass either way. What actually pins the
  -- determinism is the source assertion, and it is the one that turns red when the ORDER BY is removed.
  PERFORM pg_temp.check(
    position('ORDER BY gb.currency' in
             pg_get_functiondef('public.leave_group(uuid)'::regprocedure)) > 0,
    'the currency is chosen by an explicit ORDER BY, so the named bucket cannot vary between calls');
END $$;

-- 5. The owner cannot leave, and the refusal is not the balance rule --------------------------------
DO $$
DECLARE
  v_g2 uuid := (SELECT v FROM t_ids WHERE k='g2');
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_r  text;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u1, format('SELECT public.leave_group(%L)', v_g2));
  PERFORM pg_temp.check(v_r = '42501|The group owner cannot leave the group',
    'the owner is refused by ownership, not by a balance (' || v_r || ')');
END $$;

-- 6. A non-member is a no-op, and no row is created for them ----------------------------------------
DO $$
DECLARE
  v_g2   uuid := (SELECT v FROM t_ids WHERE k='g2');
  v_u3   uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_r    text;
  v_rows integer;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u3, format('SELECT public.leave_group(%L)', v_g2));
  PERFORM pg_temp.check(v_r = 'ok', 'a non-member gets no error (' || v_r || ')');
  SELECT count(*) INTO v_rows FROM public.group_members WHERE group_id = v_g2 AND user_id = v_u3;
  PERFORM pg_temp.check(v_rows = 0, 'and no membership row appeared');
END $$;

-- 7. The argument and authentication guards are unchanged -------------------------------------------
DO $$
DECLARE
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_g2 uuid := (SELECT v FROM t_ids WHERE k='g2');
  v_r  text;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u2, 'SELECT public.leave_group(NULL)');
  PERFORM pg_temp.check(v_r = '22004|group id is required',
    'a NULL group id is still 22004 (' || v_r || ')');

  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', '{}', true);
  BEGIN
    PERFORM public.leave_group(v_g2);
    v_r := 'ok';
  EXCEPTION WHEN OTHERS THEN
    v_r := SQLSTATE || '|' || SQLERRM;
  END;
  PERFORM set_config('role', 'none', true);
  PERFORM pg_temp.check(v_r = '42501|Not authenticated',
    'an unauthenticated caller is still refused (' || v_r || ')');
END $$;

-- 8. The structural pin: the arithmetic is not back inside this function ---------------------------
DO $$
DECLARE
  v_src text := pg_get_functiondef('public.leave_group(uuid)'::regprocedure);
BEGIN
  PERFORM pg_temp.check(position('group_balances(' in v_src) > 0,
    'leave_group asks group_balances for the money rule');
  PERFORM pg_temp.check(position('FROM public.settlements' in v_src) = 0,
    'and carries no settlement arithmetic of its own');
  PERFORM pg_temp.check(position('SUM(es.amount)' in v_src) = 0,
    'and no split arithmetic of its own');
END $$;

ROLLBACK;
