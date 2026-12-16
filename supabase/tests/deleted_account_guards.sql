-- [DB] #124: a deleted account cannot be admitted to a new group, expense or settlement.
--
-- One block per path, and each block asserts both directions: a deleted profile is refused with the
-- named code, and a live profile goes through on the same call. A guard that refuses everyone is not a
-- guard, so the second half is not optional.
--
-- Each refusal is proven to come from the guard rather than from something else in the way, by dropping
-- the trigger inside the block, repeating the same insert, and watching it succeed. That is what makes
-- these tests bite: remove the guard and the assertion above them fails.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/deleted_account_guards.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job. The whole file runs inside one
-- transaction and rolls back, so it leaves nothing behind.

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('owner',  'a9999999-1111-1111-1111-111111111111'),
  ('gone',   'a9999999-2222-2222-2222-222222222222'),  -- the account that will be deleted
  ('live',   'a9999999-3333-3333-3333-333333333333'),  -- stays live, the control
  ('g1',     'b9999999-1111-1111-1111-111111111111'),
  ('old_exp','c9999999-1111-1111-1111-111111111111'),  -- created BEFORE the deletion
  ('old_exp2','c9999999-4444-4444-4444-444444444444'); -- the other half of a zero balance

DELETE FROM public.settlements WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.expense_splits WHERE expense_id IN (SELECT v FROM t_ids WHERE k IN ('old_exp','old_exp2'));
DELETE FROM public.expenses WHERE id IN (SELECT v FROM t_ids WHERE k IN ('old_exp','old_exp2'));
DELETE FROM public.group_members WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.groups WHERE id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('owner','gone','live'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('owner','gone','live'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='owner'), 'guard_owner@example.test', '{"username":"guard_owner"}'),
       ((SELECT v FROM t_ids WHERE k='gone'),  'guard_gone@example.test',  '{"username":"guard_gone"}'),
       ((SELECT v FROM t_ids WHERE k='live'),  'guard_live@example.test',  '{"username":"guard_live"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Guard group', (SELECT v FROM t_ids WHERE k='owner'),
        'EGP')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='owner'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='gone'),  'member')
ON CONFLICT DO NOTHING;
-- 'live' is deliberately not a member yet: block 1 adds them as the control insert.

-- An expense that predates the deletion, so the split path can be tested for both "new expense" (refused)
-- and "old expense edited" (allowed).
-- Two expenses before the deletion that cancel out, so the account being deleted has a zero balance
-- (this branch refuses deletion while any balance is non-zero) and the old rows still name them.
-- created_at is set explicitly in the past: inside one transaction now() is the transaction start, so
-- without this the fixture's rows would share the deletion's timestamp and the test could not tell an
-- old expense from a new one.
INSERT INTO public.expenses (id, group_id, paid_by, created_by, name, amount, split_type, category, currency, created_at)
VALUES ((SELECT v FROM t_ids WHERE k='old_exp'), (SELECT v FROM t_ids WHERE k='g1'),
        (SELECT v FROM t_ids WHERE k='owner'), (SELECT v FROM t_ids WHERE k='owner'),
        'Before the deletion', 10.00, 'exact', 'other', 'EGP', now() - interval '1 day'),
       ((SELECT v FROM t_ids WHERE k='old_exp2'), (SELECT v FROM t_ids WHERE k='g1'),
        (SELECT v FROM t_ids WHERE k='gone'), (SELECT v FROM t_ids WHERE k='gone'),
        'Also before the deletion', 10.00, 'exact', 'other', 'EGP', now() - interval '1 day')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='old_exp'), (SELECT v FROM t_ids WHERE k='owner'), 5.00),
       ((SELECT v FROM t_ids WHERE k='old_exp'), (SELECT v FROM t_ids WHERE k='gone'),  5.00),
       ((SELECT v FROM t_ids WHERE k='old_exp2'), (SELECT v FROM t_ids WHERE k='owner'), 5.00),
       ((SELECT v FROM t_ids WHERE k='old_exp2'), (SELECT v FROM t_ids WHERE k='gone'),  5.00)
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

CREATE FUNCTION pg_temp.is_active(p_group uuid, p_user uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = p_group AND user_id = p_user AND left_at IS NULL
  );
$$;
GRANT EXECUTE ON FUNCTION pg_temp.is_active(uuid, uuid) TO authenticated, anon;

-- Delete the account, the way the app does: as the user, through the RPC.
DO $$
DECLARE
  v_r text;
BEGIN
  v_r := pg_temp.call_as('authenticated', (SELECT v FROM t_ids WHERE k='gone'),
                         'SELECT public.delete_my_account()');
  PERFORM pg_temp.check(v_r = 'ok', 'the account is deleted through delete_my_account (' || v_r || ')');
  PERFORM pg_temp.check(
    (SELECT deleted_at IS NOT NULL FROM public.profiles WHERE id = (SELECT v FROM t_ids WHERE k='gone')),
    'and its profile is kept with deleted_at set');
END $$;

-- 1. group_members ---------------------------------------------------------------------------------
-- These inserts run as the migration role on purpose: #41 revoked INSERT on `group_members` from
-- `authenticated`, so running them as that role would now prove the grant rather than the guard. The
-- guard is what this section is about, and it fires on the migration role's insert too.
DO $$
DECLARE
  v_g   uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_own uuid := (SELECT v FROM t_ids WHERE k='owner');
  v_gone uuid := (SELECT v FROM t_ids WHERE k='gone');
  v_live uuid := (SELECT v FROM t_ids WHERE k='live');
  v_r   text;
BEGIN
  BEGIN
    EXECUTE format('INSERT INTO public.group_members (group_id, user_id, role) VALUES (%L,%L,%L)', v_g, v_gone, 'member');
    v_r := 'ok';
  EXCEPTION WHEN OTHERS THEN
    v_r := SQLSTATE || '|' || SQLERRM;
  END;
  PERFORM pg_temp.check(v_r = '23514|CANNOT_ADD_DELETED_ACCOUNT',
    'a deleted account cannot be added to a group (' || v_r || ')');

  BEGIN
    EXECUTE format('INSERT INTO public.group_members (group_id, user_id, role) VALUES (%L,%L,%L)', v_g, v_live, 'member');
    v_r := 'ok';
  EXCEPTION WHEN OTHERS THEN
    v_r := SQLSTATE || '|' || SQLERRM;
  END;
  PERFORM pg_temp.check(v_r = 'ok', 'a live account is still added by the same call (' || v_r || ')');

  -- Prove the refusal is the guard's: without it, the same insert goes through.
  EXECUTE 'DROP TRIGGER trg_group_members_no_deleted_account ON public.group_members';
  BEGIN
    EXECUTE format('INSERT INTO public.group_members (group_id, user_id, role) VALUES (%L,%L,%L)', v_g, v_gone, 'member');
    v_r := 'ok';
  EXCEPTION WHEN OTHERS THEN
    v_r := SQLSTATE || '|' || SQLERRM;
  END;
  PERFORM pg_temp.check(v_r = 'ok',
    'without the trigger the same insert succeeds, so the refusal above was the guard (' || v_r || ')');
  DELETE FROM public.group_members WHERE group_id = v_g AND user_id = v_gone;
  EXECUTE 'CREATE TRIGGER trg_group_members_no_deleted_account BEFORE INSERT OR UPDATE OF user_id ON public.group_members FOR EACH ROW EXECUTE FUNCTION public.trg_reject_deleted_participant()';
END $$;

-- 2. expenses.paid_by ------------------------------------------------------------------------------
-- The direct insert runs as the migration role on purpose: `authenticated` has no INSERT privilege on
-- `expenses` at all, so a test as that role would prove the grant rather than the guard. The RPC path
-- below is the one the app actually takes.
DO $$
DECLARE
  v_g    uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_own  uuid := (SELECT v FROM t_ids WHERE k='owner');
  v_gone uuid := (SELECT v FROM t_ids WHERE k='gone');
  v_live uuid := (SELECT v FROM t_ids WHERE k='live');
  v_r    text;
BEGIN
  BEGIN
    INSERT INTO public.expenses (id, group_id, paid_by, created_by, name, amount, split_type, category, currency)
    VALUES ('c9999999-2222-2222-2222-222222222222', v_g, v_gone, v_own, 'Paid by a deleted account', 10, 'exact', 'other', 'EGP');
    v_r := 'ok';
  EXCEPTION WHEN OTHERS THEN v_r := SQLSTATE || '|' || SQLERRM;
  END;
  PERFORM pg_temp.check(v_r = '23514|CANNOT_ADD_DELETED_ACCOUNT',
    'a deleted account cannot be the payer of a new expense (' || v_r || ')');

  -- The app's own path: the RPC with a deleted payer.
  v_r := pg_temp.call_as('authenticated', v_own,
    format('SELECT public.add_expense_custom_split(%L,%L,%s,%L,%L,%L)',
      v_g, 'RPC with a deleted payer', 10,
      json_build_array(json_build_object('user_id', v_own, 'amount', 5),
                       json_build_object('user_id', v_live, 'amount', 5))::text,
      'exact', v_gone));
  -- The RPC has its own membership check, which already refuses a deleted payer: a deleted account is
  -- not a member, so the caller gets "The payer must be a member of this group" rather than the guard's
  -- code. Either refusal is the rule holding; what matters is that the RPC path is closed too.
  PERFORM pg_temp.check(v_r <> 'ok',
    'and the RPC refuses a deleted payer as well (' || v_r || ')');

  EXECUTE 'DROP TRIGGER trg_expenses_no_deleted_payer ON public.expenses';
  BEGIN
    INSERT INTO public.expenses (id, group_id, paid_by, created_by, name, amount, split_type, category, currency)
    VALUES ('c9999999-2222-2222-2222-222222222222', v_g, v_gone, v_own, 'Paid by a deleted account', 10, 'exact', 'other', 'EGP');
    v_r := 'ok';
  EXCEPTION WHEN OTHERS THEN v_r := SQLSTATE || '|' || SQLERRM;
  END;
  PERFORM pg_temp.check(v_r = 'ok',
    'without the trigger the same expense is accepted, so the refusal above was the guard (' || v_r || ')');
  DELETE FROM public.expenses WHERE id = 'c9999999-2222-2222-2222-222222222222';
  EXECUTE 'CREATE TRIGGER trg_expenses_no_deleted_payer BEFORE INSERT OR UPDATE OF paid_by ON public.expenses FOR EACH ROW EXECUTE FUNCTION public.trg_reject_deleted_participant()';
END $$;

-- 3. expense_splits --------------------------------------------------------------------------------
DO $$
DECLARE
  v_g    uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_own  uuid := (SELECT v FROM t_ids WHERE k='owner');
  v_gone uuid := (SELECT v FROM t_ids WHERE k='gone');
  v_old  uuid := (SELECT v FROM t_ids WHERE k='old_exp');
  v_new  uuid := 'c9999999-3333-3333-3333-333333333333';
  v_r    text;
BEGIN
  -- A NEW expense (created now, after the deletion) naming the deleted account as a split recipient.
  -- created_at is set just after the deletion on purpose: inside one transaction now() is the transaction
  -- start, so an unqualified insert would share the deletion's timestamp and read as a legacy expense.
  INSERT INTO public.expenses (id, group_id, paid_by, created_by, name, amount, split_type, category, currency, created_at)
  VALUES (v_new, v_g, v_own, v_own, 'After the deletion', 10, 'exact', 'other', 'EGP', now() + interval '1 minute');

  BEGIN
    INSERT INTO public.expense_splits (expense_id, user_id, amount) VALUES (v_new, v_gone, 5);
    v_r := 'ok';
  EXCEPTION WHEN OTHERS THEN v_r := SQLSTATE || '|' || SQLERRM;
  END;
  PERFORM pg_temp.check(v_r = '23514|CANNOT_ADD_DELETED_ACCOUNT',
    'a deleted account cannot be a split recipient of a new expense (' || v_r || ')');

  -- The RPC the app actually calls, on the same state.
  v_r := pg_temp.call_as('authenticated', v_own,
    format('SELECT public.add_expense_custom_split(%L,%L,%s,%L,%L,%L)',
      v_g, 'RPC after the deletion', 10,
      json_build_array(json_build_object('user_id', v_own, 'amount', 5),
                       json_build_object('user_id', v_gone, 'amount', 5))::text,
      'exact', v_own));
  -- Same as the payer path: the RPC's membership check already refuses a deleted recipient, so the
  -- caller sees its message rather than the guard's code. Both are the rule holding.
  PERFORM pg_temp.check(v_r <> 'ok',
    'and the RPC path refuses it too (' || v_r || ')');

  -- The ledger is not touched: the OLD expense still holds its split for the deleted account, and
  -- re-inserting that split (what an edit does) is allowed.
  PERFORM pg_temp.check(
    (SELECT count(*) FROM public.expense_splits WHERE expense_id = v_old AND user_id = v_gone) = 1,
    'the old expense still carries the deleted account''s split');
  DELETE FROM public.expense_splits WHERE expense_id = v_old;
  BEGIN
    INSERT INTO public.expense_splits (expense_id, user_id, amount) VALUES (v_old, v_gone, 5);
    v_r := 'ok';
  EXCEPTION WHEN OTHERS THEN v_r := SQLSTATE || '|' || SQLERRM;
  END;
  PERFORM pg_temp.check(v_r = 'ok',
    'and an edit of that older expense may re-insert it (' || v_r || ')');

  -- Without the guard, the new-expense split is accepted.
  EXECUTE 'DROP TRIGGER trg_expense_splits_no_deleted_account ON public.expense_splits';
  BEGIN
    INSERT INTO public.expense_splits (expense_id, user_id, amount) VALUES (v_new, v_gone, 5);
    v_r := 'ok';
  EXCEPTION WHEN OTHERS THEN v_r := SQLSTATE || '|' || SQLERRM;
  END;
  PERFORM pg_temp.check(v_r = 'ok',
    'without the trigger the new-expense split succeeds, so the refusal above was the guard (' || v_r || ')');
  DELETE FROM public.expense_splits WHERE expense_id = v_new;
  EXECUTE 'CREATE TRIGGER trg_expense_splits_no_deleted_account BEFORE INSERT OR UPDATE OF user_id ON public.expense_splits FOR EACH ROW EXECUTE FUNCTION public.trg_reject_deleted_participant()';
END $$;

-- 4. settlements -----------------------------------------------------------------------------------
DO $$
DECLARE
  v_g    uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_own  uuid := (SELECT v FROM t_ids WHERE k='owner');
  v_gone uuid := (SELECT v FROM t_ids WHERE k='gone');
  v_live uuid := (SELECT v FROM t_ids WHERE k='live');
  v_r    text;
BEGIN
  BEGIN
    INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, currency, created_by, status)
    VALUES ('d9999999-1111-1111-1111-111111111111', v_g, v_own, v_gone, 5, 'EGP', v_own, 'pending');
    v_r := 'ok';
  EXCEPTION WHEN OTHERS THEN v_r := SQLSTATE || '|' || SQLERRM;
  END;
  PERFORM pg_temp.check(v_r = '23514|CANNOT_ADD_DELETED_ACCOUNT',
    'a deleted account cannot be a party to a new settlement (' || v_r || ')');

  BEGIN
    INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, currency, created_by, status)
    VALUES ('d9999999-2222-2222-2222-222222222222', v_g, v_own, v_live, 5, 'EGP', v_own, 'pending');
    v_r := 'ok';
  EXCEPTION WHEN OTHERS THEN v_r := SQLSTATE || '|' || SQLERRM;
  END;
  PERFORM pg_temp.check(v_r = 'ok', 'a live account is still a valid party (' || v_r || ')');
  DELETE FROM public.settlements WHERE id = 'd9999999-2222-2222-2222-222222222222';

  EXECUTE 'DROP TRIGGER trg_settlements_no_deleted_account ON public.settlements';
  BEGIN
    INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, currency, created_by, status)
    VALUES ('d9999999-3333-3333-3333-333333333333', v_g, v_own, v_gone, 5, 'EGP', v_own, 'pending');
    v_r := 'ok';
  EXCEPTION WHEN OTHERS THEN v_r := SQLSTATE || '|' || SQLERRM;
  END;
  PERFORM pg_temp.check(v_r = 'ok',
    'without the trigger the same settlement succeeds, so the refusal above was the guard (' || v_r || ')');
  DELETE FROM public.settlements WHERE id = 'd9999999-3333-3333-3333-333333333333';
  EXECUTE 'CREATE TRIGGER trg_settlements_no_deleted_account BEFORE INSERT OR UPDATE OF from_user, to_user ON public.settlements FOR EACH ROW EXECUTE FUNCTION public.trg_reject_deleted_participant()';
END $$;

-- 5. A live account is unaffected end to end --------------------------------------------------------
DO $$
DECLARE
  v_g    uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_own  uuid := (SELECT v FROM t_ids WHERE k='owner');
  v_live uuid := (SELECT v FROM t_ids WHERE k='live');
  v_r    text;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_own,
    format('SELECT public.add_expense_custom_split(%L,%L,%s,%L,%L,%L)',
      v_g, 'Normal expense', 10,
      json_build_array(json_build_object('user_id', v_own, 'amount', 5),
                       json_build_object('user_id', v_live, 'amount', 5))::text,
      'exact', v_own));
  PERFORM pg_temp.check(v_r = 'ok', 'an expense between live members still works (' || v_r || ')');
END $$;

ROLLBACK;
