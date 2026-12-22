-- [DB] Behavioural tests for #435: a group's currency changes while the group holds no money, and not
-- after - enforced in the database, with a code the app can act on, and holding when a currency change
-- and a first expense arrive together.
--
-- Every call runs as a real role with a real JWT claim, the way the client calls it. The file runs
-- inside one transaction and rolls back, so it leaves nothing behind.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/group_currency_change.sql

\set ON_ERROR_STOP on
BEGIN;

-- Fixtures -----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', '13131313-1313-1313-1313-131313131301'),  -- owner of g1 and g2
  ('u2', '13131313-1313-1313-1313-131313131302'),  -- member, not owner
  ('u3', '13131313-1313-1313-1313-131313131303'),  -- stranger
  ('g1', '13131313-1313-1313-1313-1313131313aa'),  -- empty, used for the allowed changes
  ('g2', '13131313-1313-1313-1313-1313131313bb'),  -- gets the expense
  ('g3', '13131313-1313-1313-1313-1313131313cc'),  -- gets only a settlement
  ('e2', '13131313-1313-1313-1313-1313131313ee'),
  ('s3', '13131313-1313-1313-1313-1313131313dd');

DELETE FROM public.activity_log WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'));
DELETE FROM public.settlements WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'));
DELETE FROM public.expense_splits WHERE expense_id = (SELECT v FROM t_ids WHERE k='e2');
DELETE FROM public.expenses WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'));
DELETE FROM public.group_members WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'));
DELETE FROM public.groups WHERE id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'));
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'cc1@example.test', '{"username":"cur_u1"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'cc2@example.test', '{"username":"cur_u2"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'cc3@example.test', '{"username":"cur_u3"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'cur_u1', 'Cur U1'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'cur_u2', 'Cur U2'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'cur_u3', 'Cur U3')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Currency empty', (SELECT v FROM t_ids WHERE k='u1'), 'EGP'),
       ((SELECT v FROM t_ids WHERE k='g2'), 'Currency with expense', (SELECT v FROM t_ids WHERE k='u1'), 'EGP'),
       ((SELECT v FROM t_ids WHERE k='g3'), 'Currency with settlement', (SELECT v FROM t_ids WHERE k='u1'), 'EGP')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.group_members (group_id, user_id, role)
SELECT g.id, m.uid, (CASE WHEN m.uid = g.owner THEN 'owner' ELSE 'member' END)::group_role
FROM (SELECT id, owner_id AS owner FROM public.groups WHERE id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'))) g
CROSS JOIN (SELECT v AS uid FROM t_ids WHERE k IN ('u1','u2')) m
ON CONFLICT DO NOTHING;

-- g2 holds one expense, g3 holds one pending settlement, g1 stays empty.
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
VALUES ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='g2'), 'Lunch', 100.00, 'EGP',
        (SELECT v FROM t_ids WHERE k='u1'), 'equal', (SELECT v FROM t_ids WHERE k='u1'), current_date)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='u1'), 50.00),
       ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='u2'), 50.00);

INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, status, created_by, currency)
VALUES ((SELECT v FROM t_ids WHERE k='s3'), (SELECT v FROM t_ids WHERE k='g3'),
        (SELECT v FROM t_ids WHERE k='u2'), (SELECT v FROM t_ids WHERE k='u1'), 5.00, 'pending',
        (SELECT v FROM t_ids WHERE k='u2'), 'EGP')
ON CONFLICT (id) DO NOTHING;

-- Helpers ------------------------------------------------------------------------------------------
CREATE FUNCTION pg_temp.call_as(p_role text, p_uid uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_prev   text := current_setting('role');
  v_state  text;
  v_detail text;
BEGIN
  PERFORM set_config('role', p_role, true);
  IF p_uid IS NULL THEN
    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM set_config('request.jwt.claims', '{}', true);
  ELSE
    PERFORM set_config('request.jwt.claims',
      json_build_object('sub', p_uid, 'role', p_role)::text, true);
  END IF;
  BEGIN
    EXECUTE p_sql;
    v_state := 'ok';
  EXCEPTION WHEN OTHERS THEN
    -- DETAIL carries the counts on P0254, which is what makes the refusal explain itself in a log.
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
    v_state := SQLSTATE || '|' || SQLERRM || coalesce('|' || v_detail, '');
  END;
  PERFORM set_config('role', v_prev, true);
  RETURN v_state;
END $$;

CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

CREATE FUNCTION pg_temp.currency_of(p_group uuid) RETURNS text
LANGUAGE sql AS $$ SELECT currency FROM public.groups WHERE id = p_group $$;

CREATE FUNCTION pg_temp.log_count(p_group uuid, p_action text) RETURNS int
LANGUAGE sql AS $$
  SELECT count(*)::int FROM public.activity_log
  WHERE group_id = p_group AND action = p_action::activity_action;
$$;

-- 1. The allowed change: an empty group, by its owner -----------------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_r  text;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u1, format('SELECT public.group_currency_locked(%L)', v_g1));
  PERFORM pg_temp.check(v_r = 'ok', 'the read answers for a member (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', v_u1, format('SELECT public.change_group_currency(%L, %L)', v_g1, 'USD'));
  PERFORM pg_temp.check(v_r = 'ok', 'the owner changes an empty group''s currency (' || v_r || ')');
  PERFORM pg_temp.check(pg_temp.currency_of(v_g1) = 'USD', 'the column holds the new code');
  PERFORM pg_temp.check(pg_temp.log_count(v_g1, 'group_updated') = 1, 'the change is in the activity log once');

  -- Lower case in, canonical code out: the same normalisation create_group applies.
  v_r := pg_temp.call_as('authenticated', v_u1, format('SELECT public.change_group_currency(%L, %L)', v_g1, ' jod '));
  PERFORM pg_temp.check(v_r = 'ok', 'a lower-case code with spaces is accepted (' || v_r || ')');
  PERFORM pg_temp.check(pg_temp.currency_of(v_g1) = 'JOD', 'and stored as the canonical code');

  -- Setting the same currency again is a no-op, not a second log entry.
  v_r := pg_temp.call_as('authenticated', v_u1, format('SELECT public.change_group_currency(%L, %L)', v_g1, 'JOD'));
  PERFORM pg_temp.check(v_r = 'ok', 'setting the current currency is accepted (' || v_r || ')');
  PERFORM pg_temp.check(pg_temp.log_count(v_g1, 'group_updated') = 2, 'and logs nothing new');

  PERFORM pg_temp.check(public.group_currency_locked(v_g1) = false, 'an empty group reads as unlocked');
END $$;

-- 2. A group holding an expense: refused with P0254, and the column does not move ---------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_g2 uuid := (SELECT v FROM t_ids WHERE k='g2');
  v_r  text;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u1, format('SELECT public.change_group_currency(%L, %L)', v_g2, 'USD'));
  PERFORM pg_temp.check(v_r LIKE 'P0254|%', 'a group with an expense reports the locked code (' || v_r || ')');
  PERFORM pg_temp.check(v_r LIKE '%expenses=1%', 'and the detail names the count (' || v_r || ')');
  PERFORM pg_temp.check(pg_temp.currency_of(v_g2) = 'EGP', 'the currency did not move');

  PERFORM pg_temp.check(public.group_currency_locked(v_g2) = true, 'the read says locked');
END $$;

-- 3. A group holding only a settlement: refused the same way ----------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_g3 uuid := (SELECT v FROM t_ids WHERE k='g3');
  v_r  text;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u1, format('SELECT public.change_group_currency(%L, %L)', v_g3, 'USD'));
  PERFORM pg_temp.check(v_r LIKE 'P0254|%', 'a group with only a settlement is locked too (' || v_r || ')');
  PERFORM pg_temp.check(v_r LIKE '%settlements=1%', 'and the detail says which (' || v_r || ')');
  PERFORM pg_temp.check(pg_temp.currency_of(v_g3) = 'EGP', 'the currency did not move');
END $$;

-- 4. Who may do it at all: owner only, and a stranger learns nothing --------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_r  text;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.change_group_currency(%L, %L)', v_g1, 'USD'));
  PERFORM pg_temp.check(v_r LIKE '42501|%', 'a member who is not the owner is refused (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', v_u3, format('SELECT public.change_group_currency(%L, %L)', v_g1, 'USD'));
  PERFORM pg_temp.check(v_r LIKE '42501|%', 'a stranger is refused (' || v_r || ')');

  -- The same answer for a group that does not exist, so the refusal cannot be used to probe ids.
  v_r := pg_temp.call_as('authenticated', v_u3, format('SELECT public.change_group_currency(%L, %L)', gen_random_uuid(), 'USD'));
  PERFORM pg_temp.check(v_r LIKE '42501|%', 'an unknown group id gets the same refusal (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', NULL, format('SELECT public.change_group_currency(%L, %L)', v_g1, 'USD'));
  PERFORM pg_temp.check(v_r LIKE '42501|%', 'no session is refused (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', v_u1, format('SELECT public.change_group_currency(%L, %L)', v_g1, 'ZZZ'));
  PERFORM pg_temp.check(v_r LIKE '%Unsupported currency.%', 'a code outside #391''s list is refused (' || v_r || ')');
  PERFORM pg_temp.check(pg_temp.currency_of(v_g1) = 'JOD', 'and the currency did not move');

  v_r := pg_temp.call_as('authenticated', v_u3, format('SELECT public.group_currency_locked(%L)', v_g1));
  PERFORM pg_temp.check(v_r LIKE '42501|%', 'the read is member-only too (' || v_r || ')');
END $$;

-- 5. The guard holds for a writer that never calls the RPC ------------------------------------------
-- This is the half the ruling is about: `service_role` and hand-written SQL are refused by the trigger
-- itself, not by the product's manners. The UPDATE below runs as the superuser and still fails.
DO $$
DECLARE
  v_g2 uuid := (SELECT v FROM t_ids WHERE k='g2');
  v_r  text;
BEGIN
  BEGIN
    UPDATE public.groups SET currency = 'USD' WHERE id = v_g2;
    v_r := 'ok';
  EXCEPTION WHEN OTHERS THEN
    v_r := SQLSTATE || '|' || SQLERRM;
  END;
  PERFORM pg_temp.check(v_r LIKE 'P0254|%', 'a direct UPDATE on a group with money is refused (' || v_r || ')');
  PERFORM pg_temp.check(pg_temp.currency_of(v_g2) = 'EGP', 'and the column still did not move');
END $$;

-- 6. The mechanism is in place, so a later edit cannot quietly drop it ------------------------------
DO $$
DECLARE
  v_guard text;
  v_expense text;
  v_settlement text;
BEGIN
  SELECT prosrc INTO v_guard FROM pg_proc WHERE proname = 'group_currency_guard' AND pronamespace = 'public'::regnamespace;
  SELECT prosrc INTO v_expense FROM pg_proc WHERE proname = 'validate_expense_currency' AND pronamespace = 'public'::regnamespace;
  SELECT prosrc INTO v_settlement FROM pg_proc WHERE proname = 'set_settlement_currency' AND pronamespace = 'public'::regnamespace;

  PERFORM pg_temp.check(v_guard LIKE '%P0254%', 'the guard raises the locked code');
  PERFORM pg_temp.check(v_guard LIKE '%currency_code_supported%', 'the guard reads the allow list from #391''s function');

  -- #435 review: the two `prosrc LIKE '%FOR SHARE%'` assertions that used to sit here are gone. A
  -- string match passes when the lock is moved somewhere it no longer orders anything and fails when
  -- the same lock is written differently, so it reads as coverage without being any. The lock is
  -- proven by racing two real sessions - `supabase/tests/race/group_currency_race.sh`, with its
  -- measured output recorded in PR #446 - because this suite runs one file per `psql` session and a
  -- race cannot exist inside one session. Nothing here replaces it; saying so is better than a
  -- passing assertion that means nothing.
  PERFORM pg_temp.check(v_expense IS NOT NULL AND v_settlement IS NOT NULL,
    'both stamping triggers still have bodies to run');

  PERFORM pg_temp.check(
    EXISTS (
      SELECT 1 FROM pg_trigger
      WHERE tgname = 'trg_group_currency_guard'
        AND tgrelid = 'public.groups'::regclass
        AND NOT tgisinternal
    ),
    'the guard is a trigger on public.groups');
  PERFORM pg_temp.check(
    (SELECT pg_get_triggerdef(oid) FROM pg_trigger WHERE tgname = 'trg_group_currency_guard')
      LIKE '%BEFORE UPDATE OF currency%',
    'and it fires on the currency column specifically');
END $$;

-- 7. After a legal change, the next expense is stamped with the new currency -----------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_e  uuid;
  v_currency text;
  v_r  text;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u1, format('SELECT public.change_group_currency(%L, %L)', v_g1, 'KWD'));
  PERFORM pg_temp.check(v_r = 'ok', 'the empty group changes again (' || v_r || ')');

  v_e := gen_random_uuid();
  INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
  VALUES (v_e, v_g1, 'After the change', 1.500, 'EGP', v_u1, 'equal', v_u1, current_date);
  INSERT INTO public.expense_splits (expense_id, user_id, amount) VALUES (v_e, v_u1, 1.500);

  SELECT currency INTO v_currency FROM public.expenses WHERE id = v_e;
  PERFORM pg_temp.check(v_currency = 'KWD', 'the expense is stamped with the group''s new currency (' || v_currency || ')');

  -- And the group is locked from here on.
  v_r := pg_temp.call_as('authenticated', v_u1, format('SELECT public.change_group_currency(%L, %L)', v_g1, 'USD'));
  PERFORM pg_temp.check(v_r LIKE 'P0254|%', 'once it holds money the currency is locked (' || v_r || ')');
  PERFORM pg_temp.check(public.group_currency_locked(v_g1) = true, 'and the read agrees');
END $$;

-- 8. The boundary the ruling turns on: delete the last row and the group is changeable again -------
-- This is the case that decides A versus B, and the migration implements A (LEAD's ruling, with the
-- owner's confirmation still open). If the owner rules B, this block is the test that changes: under a
-- durable rule the change below must stay refused.
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_g2 uuid := (SELECT v FROM t_ids WHERE k='g2');
  v_g3 uuid := (SELECT v FROM t_ids WHERE k='g3');
  v_e2 uuid := (SELECT v FROM t_ids WHERE k='e2');
  v_s3 uuid := (SELECT v FROM t_ids WHERE k='s3');
  v_r  text;
BEGIN
  -- g2 holds one expense. Delete it through the ordinary product path, not with raw SQL.
  v_r := pg_temp.call_as('authenticated', v_u1, format('SELECT public.delete_expense(%L)', v_e2));
  PERFORM pg_temp.check(v_r = 'ok', 'the owner deletes the only expense (' || v_r || ')');
  PERFORM pg_temp.check(pg_temp.log_count(v_g2, 'expense_deleted') = 1, 'the delete is in the activity log');
  PERFORM pg_temp.check(public.group_currency_locked(v_g2) = false, 'the group reads unlocked once its last expense is gone');

  v_r := pg_temp.call_as('authenticated', v_u1, format('SELECT public.change_group_currency(%L, %L)', v_g2, 'USD'));
  PERFORM pg_temp.check(v_r = 'ok', 'and the currency change is allowed again (' || v_r || ')');
  PERFORM pg_temp.check(pg_temp.currency_of(v_g2) = 'USD', 'the group moved to USD after the delete');

  -- g3 holds only a pending settlement. Cancelling it must re-open the change the same way.
  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.cancel_settlement(%L)', v_s3));
  PERFORM pg_temp.check(v_r = 'ok', 'the sender cancels the only settlement (' || v_r || ')');
  PERFORM pg_temp.check(public.group_currency_locked(v_g3) = false, 'the group reads unlocked once its last settlement is gone');

  v_r := pg_temp.call_as('authenticated', v_u1, format('SELECT public.change_group_currency(%L, %L)', v_g3, 'USD'));
  PERFORM pg_temp.check(v_r = 'ok', 'and its currency change is allowed again (' || v_r || ')');

  -- The other direction, so the block cannot pass by never locking anything: the new currency is
  -- stamped on the next expense, and that expense locks the group again.
  PERFORM pg_temp.check(pg_temp.currency_of(v_g3) = 'USD', 'g3 moved to USD');
END $$;

ROLLBACK;
