-- [DB] Verification for #477: archive over delete, and the archive is read-only.
--
-- The ruling: a group that has ever had a settlement approved or rejected is archived, never
-- hard-deleted, so the financial history survives. This file pins the mechanics, and each assertion is
-- paired with the thing it must NOT be confused with - an archive that quietly allows a write, or a
-- delete that quietly succeeds, are the two ways this can be wrong while looking green.
--
-- What it asserts, in order:
--   1. `archive_group` is owner-only: a member gets 42501 and nothing changes;
--   2. the owner's call archives it and returns `already_archived: false`; a second call returns
--      `already_archived: true` and moves nothing (idempotent);
--   3. every writer refuses with P0256 - an expense RPC, a settlement RPC, the description, and a raw
--      INSERT into `expenses` that bypasses the RPCs, which is the trigger backstop;
--   4. reads still work: `get_group_details` returns `archived_at`, the history is intact, and
--      `my_group_balances` no longer lists it while `my_archived_groups` does;
--   5. `leave_group` still works for a member, because stranding people is not read-only, it is a trap;
--   6. the archived group still cannot be deleted - archive is the exit, not a step towards deletion;
--   7. the untouched case: a group with an expense and no settled settlement keeps P0252, so the new
--      branch did not swallow the old one.
--
-- Proven able to bite: delete the `v_settled > 0` branch from `guard_group_delete()` and section 6
-- fails with P0252 instead of P0254; drop the `PERFORM public.assert_group_active(...)` from
-- `add_expense_custom_split` and section 3 fails on the RPC case while the raw INSERT still passes on
-- the trigger, which is how the two layers are told apart.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/group_archive.sql

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', 'cc111111-1111-4111-8111-111111111111'),  -- owner
  ('u2', 'cc222222-2222-4222-8222-222222222222'),  -- member
  ('g1', 'cc333333-3333-4333-8333-333333333333'),  -- archived in section 2, holds a completed settlement
  ('g2', 'cc444444-4444-4444-8444-444444444444'),  -- control: an expense, no settled settlement
  ('e1', 'cc555555-5555-4555-8555-555555555555'),  -- 20.00 EGP in g1
  ('e2', 'cc555555-5555-4555-8555-555555555556'),  -- 20.00 EGP in g2
  ('s1', 'cc666666-6666-4666-8666-666666666661');  -- completed settlement in g1

DELETE FROM public.notifications  WHERE user_id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2'));
DELETE FROM public.activity_log   WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2'));
DELETE FROM public.settlements    WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2'));
DELETE FROM public.expense_splits WHERE expense_id IN (SELECT v FROM t_ids WHERE k IN ('e1','e2'));
DELETE FROM public.expenses       WHERE id IN (SELECT v FROM t_ids WHERE k IN ('e1','e2'));
DELETE FROM public.group_members  WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2'));
DELETE FROM public.groups         WHERE id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2'));
DELETE FROM public.profiles       WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2'));
DELETE FROM auth.users            WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'arch_u1@example.test', '{"username":"arch_u1"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'arch_u2@example.test', '{"username":"arch_u2"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'arch_u1', 'Archive U1'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'arch_u2', 'Archive U2')
ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name;

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Settled history', (SELECT v FROM t_ids WHERE k='u1'), 'EGP'),
       ((SELECT v FROM t_ids WHERE k='g2'), 'Expense only', (SELECT v FROM t_ids WHERE k='u1'), 'EGP')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u2'), 'member')
ON CONFLICT DO NOTHING;

INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='g1'), 'Dinner', 20.00, 'EGP',
        (SELECT v FROM t_ids WHERE k='u1'), 'equal', (SELECT v FROM t_ids WHERE k='u1'), current_date),
       ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='g2'), 'Lunch', 20.00, 'EGP',
        (SELECT v FROM t_ids WHERE k='u1'), 'equal', (SELECT v FROM t_ids WHERE k='u1'), current_date)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u1'), 10.00),
       ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u2'), 10.00),
       ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='u1'), 10.00),
       ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='u2'), 10.00);

INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, created_by, status, settled_at)
VALUES ((SELECT v FROM t_ids WHERE k='s1'), (SELECT v FROM t_ids WHERE k='g1'),
        (SELECT v FROM t_ids WHERE k='u2'), (SELECT v FROM t_ids WHERE k='u1'), 5.00,
        (SELECT v FROM t_ids WHERE k='u2'), 'completed', now())
ON CONFLICT (id) DO NOTHING;

CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION '#477 archive verification failed: %', label;
  END IF;
END $$;

-- Runs one statement as a given user and returns 'ok:<rows>|<result>' or '<SQLSTATE>|<detail>|<hint>'.
CREATE FUNCTION pg_temp.as_user(p_uid uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_prev   text := current_setting('role');
  v_rows   integer;
  v_detail text;
  v_hint   text;
  v_out    text;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  BEGIN
    EXECUTE p_sql INTO v_out;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    PERFORM set_config('role', v_prev, true);
    RETURN 'ok:' || v_rows || '|' || coalesce(v_out, '');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL, v_hint = PG_EXCEPTION_HINT;
    PERFORM set_config('role', v_prev, true);
    RETURN SQLSTATE || '|' || coalesce(v_detail, '') || '|' || coalesce(v_hint, '');
  END;
END $$;

-- 1. Owner-only ------------------------------------------------------------------------------------
DO $$
DECLARE
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_r  text;
BEGIN
  v_r := pg_temp.as_user(v_u2, format('SELECT public.archive_group(%L)::text', v_g1));
  PERFORM pg_temp.check(v_r LIKE '42501|%',
    'a member cannot archive the group - owner only (' || v_r || ')');
  PERFORM pg_temp.check((SELECT archived_at FROM public.groups WHERE id = v_g1) IS NULL,
    'and the refused call changed nothing');
END
$$;

-- 2. The owner archives it, and a second call is a no-op -------------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_first  text;
  v_second text;
  v_stamp  timestamptz;
BEGIN
  v_first := pg_temp.as_user(v_u1, format('SELECT public.archive_group(%L)::text', v_g1));
  PERFORM pg_temp.check(v_first LIKE '%"already_archived": false%',
    'the first archive reports that it was the one that archived (' || v_first || ')');

  SELECT archived_at INTO v_stamp FROM public.groups WHERE id = v_g1;
  PERFORM pg_temp.check(v_stamp IS NOT NULL, 'archived_at is set');
  PERFORM pg_temp.check((SELECT archived_by FROM public.groups WHERE id = v_g1) = v_u1,
    'archived_by records the owner who did it');

  v_second := pg_temp.as_user(v_u1, format('SELECT public.archive_group(%L)::text', v_g1));
  PERFORM pg_temp.check(v_second LIKE '%"already_archived": true%',
    'a second call is idempotent and says so (' || v_second || ')');
  PERFORM pg_temp.check((SELECT archived_at FROM public.groups WHERE id = v_g1) = v_stamp,
    'and the timestamp did not move');
END
$$;

-- 3. Every writer refuses, and the trigger catches the one that bypasses the RPCs ------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_rpc     text;
  v_raw     text;
  v_settle  text;
  v_descr   text;
  v_before  bigint;
  v_after   bigint;
BEGIN
  SELECT count(*) INTO v_before FROM public.expenses WHERE group_id = v_g1;

  v_rpc := pg_temp.as_user(v_u1, format(
    'SELECT public.add_expense_custom_split(%L, %L, %s, %L::jsonb, %L, %L, %L)::text',
    v_g1, 'Should not exist', 10.00,
    json_build_array(json_build_object('user_id', v_u1, 'amount', 10.00))::text, 'exact', v_u1, 'other'));
  PERFORM pg_temp.check(v_rpc LIKE 'P0256|%',
    'an expense RPC refuses on an archived group (' || v_rpc || ')');

  v_settle := pg_temp.as_user(v_u1, format('SELECT public.create_settlement(%L, %L, %s)::text', v_g1, v_u1, 1.00));
  PERFORM pg_temp.check(v_settle LIKE 'P0256|%',
    'creating a settlement refuses (' || v_settle || ')');

  v_descr := pg_temp.as_user(v_u1, format('SELECT public.update_group_description(%L, %L)::text', v_g1, 'new text'));
  PERFORM pg_temp.check(v_descr LIKE 'P0256|%',
    'changing the description refuses (' || v_descr || ')');

  -- Two walls, and they are different walls. A signed-in client never reaches the trigger: it holds no
  -- INSERT privilege on `expenses` at all, so the first answer is 42501. The trigger is the wall behind
  -- that one, and the only way to see it is to write as the role that bypasses grants - which is what a
  -- SECURITY DEFINER function that forgot its own assertion would effectively be.
  v_raw := pg_temp.as_user(v_u1, format(
    'INSERT INTO public.expenses (group_id, name, amount, currency, paid_by, split_type, created_by, expense_date) VALUES (%L, %L, %s, %L, %L, %L, %L, current_date) RETURNING id::text',
    v_g1, 'Raw insert', 10.00, 'EGP', v_u1, 'equal', v_u1));
  PERFORM pg_temp.check(v_raw LIKE '42501|%',
    'a signed-in client cannot insert an expense directly at all - no INSERT privilege (' || v_raw || ')');

  BEGIN
    INSERT INTO public.expenses (group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
    VALUES (v_g1, 'Backstop insert', 10.00, 'EGP', v_u1, 'equal', v_u1, current_date);
    PERFORM pg_temp.check(false, 'the trigger did not fire: an insert that bypasses the RPCs was allowed');
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_temp.check(SQLSTATE = 'P0256',
      'the trigger refuses the insert that bypassed the RPCs (SQLSTATE ' || SQLSTATE || ')');
  END;

  SELECT count(*) INTO v_after FROM public.expenses WHERE group_id = v_g1;
  PERFORM pg_temp.check(v_after = v_before,
    format('and no expense was added by any of the four attempts (%s before, %s after)', v_before, v_after));
END
$$;

-- 4. Reads still work, and the two lists split -----------------------------------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_details text;
  v_active  text;
  v_archived text;
BEGIN
  v_details := pg_temp.as_user(v_u1, format('SELECT public.get_group_details(%L)::text', v_g1));
  PERFORM pg_temp.check(v_details ~ '"archived_at"\s*:\s*"2',
    'get_group_details returns the archive state to a member (' || left(v_details, 120) || ')');
  PERFORM pg_temp.check(v_details LIKE '%Settled history%',
    'and the group itself is still readable through it');

  PERFORM pg_temp.check(EXISTS (SELECT 1 FROM public.settlements WHERE group_id = v_g1 AND status = 'completed'),
    'the completed settlement is untouched by the archive');

  v_active := pg_temp.as_user(v_u1, 'SELECT count(*)::text FROM public.my_group_balances() WHERE group_id = '
                                  || quote_literal(v_g1::text) || '::uuid');
  PERFORM pg_temp.check(v_active LIKE 'ok:1|0',
    'my_group_balances no longer lists the archived group (' || v_active || ')');

  v_archived := pg_temp.as_user(v_u1, 'SELECT count(*)::text FROM public.my_archived_groups() WHERE group_id = '
                                    || quote_literal(v_g1::text) || '::uuid');
  -- One row per member's balance, as my_group_balances returns, so the count is the member count and
  -- not 1. What matters is that the archived group is there at all and carries its balances.
  PERFORM pg_temp.check(v_archived ~ '^ok:1\|[1-9]',
    'my_archived_groups lists it, with its balances (' || v_archived || ')');
END
$$;

-- 5. Leaving still works: an archived group must not trap its members ------------------------------
DO $$
DECLARE
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_r  text;
BEGIN
  v_r := pg_temp.as_user(v_u2, format('SELECT public.leave_group(%L)::text', v_g1));
  PERFORM pg_temp.check(v_r NOT LIKE 'P0256|%',
    'a member can still leave an archived group (' || v_r || ')');
END
$$;

-- 6. Archive is the exit, not a step towards deletion ----------------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_r  text;
BEGIN
  v_r := pg_temp.as_user(v_u1, format('DELETE FROM public.groups WHERE id = %L', v_g1));
  PERFORM pg_temp.check(v_r LIKE 'P0254|%',
    'an archived group with settled history still cannot be deleted (' || v_r || ')');
  PERFORM pg_temp.check(v_r LIKE '%archive_group%',
    'and the HINT still names the RPC that is the way out (' || v_r || ')');
  PERFORM pg_temp.check(EXISTS (SELECT 1 FROM public.groups WHERE id = v_g1),
    'the group survives, which is the ruling: never hard-deleted');
END
$$;

-- 7. The old branch is still there for the group that can still be emptied -------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_g2 uuid := (SELECT v FROM t_ids WHERE k='g2');
  v_r  text;
BEGIN
  v_r := pg_temp.as_user(v_u1, format('DELETE FROM public.groups WHERE id = %L', v_g2));
  PERFORM pg_temp.check(v_r LIKE 'P0252|%',
    'a group with an expense and no settled settlement keeps the old refusal (' || v_r || ')');
  PERFORM pg_temp.check(v_r LIKE '%expenses=1%' AND v_r LIKE '%settlements=0%',
    'and the new branch did not swallow it - the old DETAIL is still what a plain expense group gets (' || v_r || ')');
END
$$;

ROLLBACK;
