-- [DB] Verification for #477: a settled settlement is a dead end, pinned state by state.
--
-- WHY THIS FILE EXISTS. #477 describes a group that can never be deleted: the delete guard counts
-- every settlement row whatever its status, a settled row is updated in place rather than removed,
-- and nothing in the product can remove it afterwards. That was established by reading the
-- migrations. This file makes it a machine-checked statement, so the ruling on #477 and whoever
-- implements it both start from behaviour rather than from prose.
--
-- THE RULING LANDED, AND THIS FILE CHANGED WITH IT - which is what the paragraph above asked for.
-- `20261226020000_group_archive` gives the guard a branch for exactly this case: a group with an
-- approved or rejected settlement now refuses the delete with P0254 and a HINT naming
-- `archive_group()`, instead of P0252. The dead end is unchanged as a fact - the group still cannot be
-- deleted - but it is now a sentence that leads somewhere rather than a wall. Sections 1 and 4 assert
-- P0254; `supabase/tests/group_archive.sql` is where the archive path itself is pinned.
--
-- What it asserts, in order:
--   1. a group whose only money is one `rejected` settlement cannot be deleted: P0252, with
--      `expenses=0 settlements=1` in DETAIL, and the group still there afterwards;
--   2. the sender cannot cancel that settlement: P0253, because it is no longer pending;
--   3. nobody can delete the row directly either: `authenticated` holds SELECT only on
--      `settlements`, so the statement is refused with 42501 before any policy is consulted;
--   4. the same for a `completed` settlement in a group that also holds an expense: P0253 on the
--      cancel, and P0252 with `expenses=1 settlements=1` on the delete;
--   5. the contrast that makes the dead end specific: a `pending` settlement can be cancelled, the
--      row goes, and the group then deletes cleanly.
--
-- Proven able to bite: with the guard's settlement count narrowed to `status = 'pending'`, section 1
-- fails - the delete succeeds and the group disappears - and the file says so with its own sentence.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/settled_settlement_dead_end.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job. The whole file runs in one transaction
-- and rolls back, so it leaves nothing behind.

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', 'bb111111-1111-4111-8111-111111111111'),  -- owner of all three groups, recipient of each settlement
  ('u2', 'bb222222-2222-4222-8222-222222222222'),  -- member, the sender in each settlement
  ('g1', 'bb333333-3333-4333-8333-333333333333'),  -- one rejected settlement, no expenses
  ('g2', 'bb444444-4444-4444-8444-444444444444'),  -- one expense and one completed settlement
  ('g3', 'bb555555-5555-4555-8555-555555555555'),  -- one pending settlement, the contrast
  ('e1', 'bb666666-6666-4666-8666-666666666666'),  -- 20.00 EGP in g2, split 50/50
  ('s1', 'bb777777-7777-4777-8777-777777777771'),  -- rejected
  ('s2', 'bb777777-7777-4777-8777-777777777772'),  -- approved, becomes completed
  ('s3', 'bb777777-7777-4777-8777-777777777773');  -- pending, cancelled in section 5

DELETE FROM public.notifications  WHERE user_id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2'));
DELETE FROM public.activity_log   WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'));
DELETE FROM public.settlements    WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'));
DELETE FROM public.expense_splits WHERE expense_id = (SELECT v FROM t_ids WHERE k='e1');
DELETE FROM public.expenses       WHERE id = (SELECT v FROM t_ids WHERE k='e1');
DELETE FROM public.group_members  WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'));
DELETE FROM public.groups         WHERE id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'));
DELETE FROM public.profiles       WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2'));
DELETE FROM auth.users            WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'dead_u1@example.test', '{"username":"dead_u1"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'dead_u2@example.test', '{"username":"dead_u2"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'dead_u1', 'Dead End U1'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'dead_u2', 'Dead End U2')
ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name;

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Rejected settlement only', (SELECT v FROM t_ids WHERE k='u1'), 'EGP'),
       ((SELECT v FROM t_ids WHERE k='g2'), 'Expense and completed settlement', (SELECT v FROM t_ids WHERE k='u1'), 'EGP'),
       ((SELECT v FROM t_ids WHERE k='g3'), 'Pending settlement', (SELECT v FROM t_ids WHERE k='u1'), 'EGP')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g3'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g3'), (SELECT v FROM t_ids WHERE k='u2'), 'member')
ON CONFLICT DO NOTHING;

-- g2 needs a real debt for the approval to be honest: u2 owes 10 of a 20 EGP expense paid by u1.
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='g2'), 'Dinner', 20.00, 'EGP',
        (SELECT v FROM t_ids WHERE k='u1'), 'equal', (SELECT v FROM t_ids WHERE k='u1'), current_date)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u1'), 10.00),
       ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u2'), 10.00);

-- The currency is stamped by the trigger from the group, so it is not passed here.
INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, created_by, status)
VALUES ((SELECT v FROM t_ids WHERE k='s1'), (SELECT v FROM t_ids WHERE k='g1'),
        (SELECT v FROM t_ids WHERE k='u2'), (SELECT v FROM t_ids WHERE k='u1'), 5.00,
        (SELECT v FROM t_ids WHERE k='u2'), 'rejected'),
       ((SELECT v FROM t_ids WHERE k='s2'), (SELECT v FROM t_ids WHERE k='g2'),
        (SELECT v FROM t_ids WHERE k='u2'), (SELECT v FROM t_ids WHERE k='u1'), 5.00,
        (SELECT v FROM t_ids WHERE k='u2'), 'pending'),
       ((SELECT v FROM t_ids WHERE k='s3'), (SELECT v FROM t_ids WHERE k='g3'),
        (SELECT v FROM t_ids WHERE k='u2'), (SELECT v FROM t_ids WHERE k='u1'), 3.00,
        (SELECT v FROM t_ids WHERE k='u2'), 'pending')
ON CONFLICT (id) DO NOTHING;

-- Helpers ------------------------------------------------------------------------------------------
CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION '#477 verification failed: %', label;
  END IF;
END $$;

-- Runs one statement as a given user and returns 'ok:<rows>' or '<SQLSTATE>|<detail>|<hint>'.
CREATE FUNCTION pg_temp.as_user(p_uid uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_prev   text := current_setting('role');
  v_rows   integer;
  v_detail text;
  v_hint   text;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  BEGIN
    EXECUTE p_sql;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    PERFORM set_config('role', v_prev, true);
    RETURN 'ok:' || v_rows;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL, v_hint = PG_EXCEPTION_HINT;
    PERFORM set_config('role', v_prev, true);
    RETURN SQLSTATE || '|' || coalesce(v_detail, '') || '|' || coalesce(v_hint, '');
  END;
END $$;

-- The approval that turns s2 into a completed settlement, run as the recipient.
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_s2 uuid := (SELECT v FROM t_ids WHERE k='s2');
  v_status text;
BEGIN
  PERFORM pg_temp.as_user(v_u1, format('SELECT public.respond_to_settlement(%L, %L)', v_s2, 'approve'));

  SELECT s.status::text INTO v_status FROM public.settlements s WHERE s.id = v_s2;
  PERFORM pg_temp.check(v_status = 'completed',
    'the fixture settlement was approved and is now completed (it is ' || coalesce(v_status, 'missing') || ')');
END
$$;

-- 1. A group whose only money is one rejected settlement cannot be deleted -------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_r  text;
BEGIN
  v_r := pg_temp.as_user(v_u1, format('DELETE FROM public.groups WHERE id = %L', v_g1));

  PERFORM pg_temp.check(v_r LIKE 'P0254|%',
    'a group holding only a rejected settlement cannot be deleted, and says to archive it (' || v_r || ')');
  PERFORM pg_temp.check(v_r LIKE '%settled_settlements=1%',
    'and the refusal names the settled settlement as the reason (' || v_r || ')');
  PERFORM pg_temp.check(v_r LIKE '%archive_group%',
    'and the HINT names the RPC that is the way out (' || v_r || ')');
  PERFORM pg_temp.check(EXISTS (SELECT 1 FROM public.groups WHERE id = v_g1),
    'the group survives the refused delete');
END
$$;

-- 2. The sender cannot cancel the settled settlement -----------------------------------------------
DO $$
DECLARE
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_s1 uuid := (SELECT v FROM t_ids WHERE k='s1');
  v_r  text;
BEGIN
  v_r := pg_temp.as_user(v_u2, format('SELECT public.cancel_settlement(%L)', v_s1));

  PERFORM pg_temp.check(v_r LIKE 'P0253|%',
    'the sender cannot cancel a rejected settlement (' || v_r || ')');
  PERFORM pg_temp.check(EXISTS (SELECT 1 FROM public.settlements WHERE id = v_s1),
    'and the row is still there, so the refusal removed nothing');
END
$$;

-- 3. Nobody can delete the row directly ------------------------------------------------------------
DO $$
DECLARE
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_s1 uuid := (SELECT v FROM t_ids WHERE k='s1');
  v_r  text;
BEGIN
  v_r := pg_temp.as_user(v_u2, format('DELETE FROM public.settlements WHERE id = %L', v_s1));

  PERFORM pg_temp.check(v_r LIKE '42501|%',
    'a signed-in user cannot delete a settlement row directly - authenticated holds SELECT only (' || v_r || ')');
  PERFORM pg_temp.check(EXISTS (SELECT 1 FROM public.settlements WHERE id = v_s1),
    'and the row survives the direct delete attempt');
END
$$;

-- 4. The same for a completed settlement, in a group that also holds an expense --------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_g2 uuid := (SELECT v FROM t_ids WHERE k='g2');
  v_s2 uuid := (SELECT v FROM t_ids WHERE k='s2');
  v_cancel text;
  v_delete text;
BEGIN
  v_cancel := pg_temp.as_user(v_u2, format('SELECT public.cancel_settlement(%L)', v_s2));
  PERFORM pg_temp.check(v_cancel LIKE 'P0253|%',
    'the sender cannot cancel a completed settlement (' || v_cancel || ')');

  v_delete := pg_temp.as_user(v_u1, format('DELETE FROM public.groups WHERE id = %L', v_g2));
  PERFORM pg_temp.check(v_delete LIKE 'P0254|%',
    'the group holding the completed settlement cannot be deleted, and says to archive it (' || v_delete || ')');
  PERFORM pg_temp.check(v_delete LIKE '%expenses=1%' AND v_delete LIKE '%settlements=1%'
                        AND v_delete LIKE '%settled_settlements=1%',
    'and the refusal counts the expense, the settlement and the settled one (' || v_delete || ')');
  PERFORM pg_temp.check(EXISTS (SELECT 1 FROM public.settlements WHERE id = v_s2 AND status = 'completed'),
    'the completed settlement is untouched');
END
$$;

-- 5. The contrast: a pending settlement can be cancelled, and then the group deletes ---------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_g3 uuid := (SELECT v FROM t_ids WHERE k='g3');
  v_s3 uuid := (SELECT v FROM t_ids WHERE k='s3');
  v_cancel text;
  v_delete text;
BEGIN
  v_cancel := pg_temp.as_user(v_u2, format('SELECT public.cancel_settlement(%L)', v_s3));
  PERFORM pg_temp.check(v_cancel LIKE 'ok:%',
    'a pending settlement can be cancelled, which is the path a settled one loses (' || v_cancel || ')');
  PERFORM pg_temp.check(NOT EXISTS (SELECT 1 FROM public.settlements WHERE id = v_s3),
    'and cancelling removes the row');

  v_delete := pg_temp.as_user(v_u1, format('DELETE FROM public.groups WHERE id = %L', v_g3));
  PERFORM pg_temp.check(v_delete LIKE 'ok:1',
    'with the settlement gone and no expenses, the group deletes cleanly (' || v_delete || ')');
  PERFORM pg_temp.check(NOT EXISTS (SELECT 1 FROM public.groups WHERE id = v_g3),
    'and the group is gone');
END
$$;

ROLLBACK;
