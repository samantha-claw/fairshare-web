-- [DB] Behavioural tests for #171: `get_dashboard_data()` reports a per-group `last_activity_at`.
--
-- The dashboard's range selector used to filter on `created_at`, so "Last 7 days" meant groups created
-- in the last 7 days. The reader now reports the greatest of the group's newest expense, its newest
-- settlement and its own `created_at`, and the client filters on that. What these assertions pin is the
-- part that is easy to get wrong and invisible in a type check: which timestamp each shape resolves to.
--
-- The three shapes that expose a mistake are a group with no expenses, a group whose only activity is a
-- settlement, and a group with neither - a NULL from `GREATEST` would surface as a missing key rather
-- than a wrong time, and the client's comparison would silently drop the group. The last two cases pin
-- decisions the migration states in prose: a settlement counts whatever its status, and the newer of the
-- two money rows wins regardless of which table it is in.
--
-- The shape assertions exist because the field is additive: every key the app read before must still be
-- there, and the only new key is the one this issue adds.
--
-- The whole file runs inside one transaction and rolls back, so it leaves nothing behind.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/dashboard_group_last_activity.sql
--
-- CI runs every file in supabase/tests on each PR, in the Migrations job.

\set ON_ERROR_STOP on
BEGIN;

-- Fixtures -----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1',        '1a1a1a1a-1a1a-4a1a-8a1a-1a1a1a1a1a1a'),  -- the caller
  ('u2',        '2b2b2b2b-2b2b-4b2b-8b2b-2b2b2b2b2b2b'),  -- the other member
  ('u3',        '3c3c3c3c-3c3c-4c3c-8c3c-3c3c3c3c3c3c'),  -- not in any group of u1's
  ('g_empty',   '4d4d4d4d-4d4d-4d4d-8d4d-4d4d4d4d4d4d'),  -- created 10 days ago, nothing in it
  ('g_settle',  '5e5e5e5e-5e5e-4e5e-8e5e-5e5e5e5e5e5e'),  -- only a settlement, 2 days ago
  ('g_both',    '6f6f6f6f-6f6f-4f6f-8f6f-6f6f6f6f6f6f'),  -- expense 6 days ago, settlement 2 days ago
  ('g_exp',     '7a7a7a7a-7a7a-4a7a-8a7a-7a7a7a7a7a7a'),  -- expense 1 day ago, settlement 9 days ago
  ('g_rejected','8b8b8b8b-8b8b-4b8b-8b8b-8b8b8b8b8b8b'),  -- only a REJECTED settlement, 3 days ago
  ('g_other',   '9c9c9c9c-9c9c-4c9c-8c9c-9c9c9c9c9c9c'),  -- u3's group: must not appear for u1
  ('e1',        'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1'),
  ('e2',        'b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2');

-- Every timestamp the fixtures use, so an assertion compares a value rather than re-deriving one.
CREATE TEMP TABLE t_at (k text PRIMARY KEY, at timestamptz);
INSERT INTO t_at VALUES
  ('empty_created',     now() - interval '10 days'),
  ('settle_created',    now() - interval '40 days'),
  ('settle_activity',   now() - interval '2 days'),
  ('both_created',      now() - interval '40 days'),
  ('both_expense',      now() - interval '6 days'),
  ('both_settlement',   now() - interval '2 days'),
  ('exp_created',       now() - interval '40 days'),
  ('exp_expense',       now() - interval '1 day'),
  ('exp_settlement',    now() - interval '9 days'),
  ('rejected_created',  now() - interval '40 days'),
  ('rejected_settle',   now() - interval '3 days');

DELETE FROM public.activity_log WHERE group_id IN (SELECT v FROM t_ids WHERE k LIKE 'g\_%');
DELETE FROM public.settlements WHERE group_id IN (SELECT v FROM t_ids WHERE k LIKE 'g\_%');
DELETE FROM public.expense_splits WHERE expense_id IN (SELECT v FROM t_ids WHERE k IN ('e1','e2'));
DELETE FROM public.expenses WHERE id IN (SELECT v FROM t_ids WHERE k IN ('e1','e2'));
DELETE FROM public.group_members WHERE user_id IN (SELECT v FROM t_ids WHERE k LIKE 'u\_%')
   OR group_id IN (SELECT v FROM t_ids WHERE k LIKE 'g\_%');
DELETE FROM public.groups WHERE id IN (SELECT v FROM t_ids WHERE k LIKE 'g\_%');
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k LIKE 'u\_%');
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k LIKE 'u\_%');

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'la_u1@example.test', '{"username":"la_u1"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'la_u2@example.test', '{"username":"la_u2"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'la_u3@example.test', '{"username":"la_u3"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'la_u1', 'Owner'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'la_u2', 'Member'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'la_u3', 'Stranger')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.groups (id, name, currency, owner_id, created_at)
VALUES ((SELECT v FROM t_ids WHERE k='g_empty'),    'Empty',    'USD', (SELECT v FROM t_ids WHERE k='u1'), (SELECT at FROM t_at WHERE k='empty_created')),
       ((SELECT v FROM t_ids WHERE k='g_settle'),   'Settle',   'USD', (SELECT v FROM t_ids WHERE k='u1'), (SELECT at FROM t_at WHERE k='settle_created')),
       ((SELECT v FROM t_ids WHERE k='g_both'),     'Both',     'USD', (SELECT v FROM t_ids WHERE k='u1'), (SELECT at FROM t_at WHERE k='both_created')),
       ((SELECT v FROM t_ids WHERE k='g_exp'),      'Expense',  'USD', (SELECT v FROM t_ids WHERE k='u1'), (SELECT at FROM t_at WHERE k='exp_created')),
       ((SELECT v FROM t_ids WHERE k='g_rejected'), 'Rejected', 'USD', (SELECT v FROM t_ids WHERE k='u1'), (SELECT at FROM t_at WHERE k='rejected_created')),
       ((SELECT v FROM t_ids WHERE k='g_other'),    'Other',    'USD', (SELECT v FROM t_ids WHERE k='u3'), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g_empty'),    (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g_empty'),    (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g_settle'),   (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g_settle'),   (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g_both'),     (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g_both'),     (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g_exp'),      (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g_exp'),      (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g_rejected'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g_rejected'), (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g_other'),    (SELECT v FROM t_ids WHERE k='u3'), 'owner')
ON CONFLICT DO NOTHING;

-- Expenses, with the splits their amount requires, at explicit times.
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date, created_at)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='g_both'), 'Dinner', 10.00, 'USD',
        (SELECT v FROM t_ids WHERE k='u1'), 'equal', (SELECT v FROM t_ids WHERE k='u1'), current_date,
        (SELECT at FROM t_at WHERE k='both_expense')),
       ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='g_exp'), 'Taxi', 10.00, 'USD',
        (SELECT v FROM t_ids WHERE k='u1'), 'equal', (SELECT v FROM t_ids WHERE k='u1'), current_date,
        (SELECT at FROM t_at WHERE k='exp_expense'))
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u1'), 5.00),
       ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u2'), 5.00),
       ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='u1'), 5.00),
       ((SELECT v FROM t_ids WHERE k='e2'), (SELECT v FROM t_ids WHERE k='u2'), 5.00);

INSERT INTO public.settlements (group_id, from_user, to_user, amount, currency, status, created_by, created_at, settled_at)
VALUES ((SELECT v FROM t_ids WHERE k='g_settle'),   (SELECT v FROM t_ids WHERE k='u2'), (SELECT v FROM t_ids WHERE k='u1'), 5.00, 'USD', 'completed',
        (SELECT v FROM t_ids WHERE k='u2'), (SELECT at FROM t_at WHERE k='settle_activity'),   (SELECT at FROM t_at WHERE k='settle_activity')),
       ((SELECT v FROM t_ids WHERE k='g_both'),     (SELECT v FROM t_ids WHERE k='u2'), (SELECT v FROM t_ids WHERE k='u1'), 5.00, 'USD', 'completed',
        (SELECT v FROM t_ids WHERE k='u2'), (SELECT at FROM t_at WHERE k='both_settlement'),  (SELECT at FROM t_at WHERE k='both_settlement')),
       ((SELECT v FROM t_ids WHERE k='g_exp'),      (SELECT v FROM t_ids WHERE k='u2'), (SELECT v FROM t_ids WHERE k='u1'), 5.00, 'USD', 'completed',
        (SELECT v FROM t_ids WHERE k='u2'), (SELECT at FROM t_at WHERE k='exp_settlement'),   (SELECT at FROM t_at WHERE k='exp_settlement')),
       ((SELECT v FROM t_ids WHERE k='g_rejected'), (SELECT v FROM t_ids WHERE k='u2'), (SELECT v FROM t_ids WHERE k='u1'), 5.00, 'USD', 'rejected',
        (SELECT v FROM t_ids WHERE k='u2'), (SELECT at FROM t_at WHERE k='rejected_settle'),  (SELECT at FROM t_at WHERE k='rejected_settle'));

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

-- The reader, called with a JWT claim, flattened to one row per group.
CREATE TEMP TABLE t_rows AS
SELECT (g->>'group_id')::uuid                            AS group_id,
       (g->>'last_activity_at')::timestamptz            AS last_activity_at,
       (g->>'created_at')::timestamptz                  AS created_at,
       g                                                AS row
FROM (
  SELECT set_config('request.jwt.claim.sub', (SELECT v FROM t_ids WHERE k='u1')::text, true)
) _,
LATERAL jsonb_array_elements(public.get_dashboard_data()::jsonb->'groups') g;

CREATE FUNCTION pg_temp.activity_of(p_group uuid) RETURNS timestamptz
LANGUAGE sql STABLE AS $$
  SELECT last_activity_at FROM t_rows WHERE group_id = p_group;
$$;

-- Assertions --------------------------------------------------------------------------------------
SELECT pg_temp.check(
  (SELECT count(*) FROM t_rows) = 5,
  'the caller sees their five groups and not the stranger''s (' || (SELECT count(*) FROM t_rows) || ')');

SELECT pg_temp.check(
  (SELECT count(*) FROM t_rows WHERE group_id = (SELECT v FROM t_ids WHERE k='g_other')) = 0,
  'a group the caller is not in is not listed');

SELECT pg_temp.check(
  pg_temp.activity_of((SELECT v FROM t_ids WHERE k='g_empty')) = (SELECT at FROM t_at WHERE k='empty_created'),
  'a group with no expenses and no settlements reports its own created_at');

SELECT pg_temp.check(
  pg_temp.activity_of((SELECT v FROM t_ids WHERE k='g_settle')) = (SELECT at FROM t_at WHERE k='settle_activity'),
  'a group whose only activity is a settlement reports the settlement');

SELECT pg_temp.check(
  pg_temp.activity_of((SELECT v FROM t_ids WHERE k='g_both')) = (SELECT at FROM t_at WHERE k='both_settlement'),
  'with both rows present, the newer settlement wins');

SELECT pg_temp.check(
  pg_temp.activity_of((SELECT v FROM t_ids WHERE k='g_exp')) = (SELECT at FROM t_at WHERE k='exp_expense'),
  'with both rows present, the newer expense wins');

SELECT pg_temp.check(
  pg_temp.activity_of((SELECT v FROM t_ids WHERE k='g_rejected')) = (SELECT at FROM t_at WHERE k='rejected_settle'),
  'a rejected settlement still counts as the group having activity');

SELECT pg_temp.check(
  (SELECT count(*) FROM t_rows WHERE last_activity_at IS NULL) = 0,
  'no group reports a NULL activity time');

-- Additive, and nothing removed: the key set is exactly what the app read before plus this one.
SELECT pg_temp.check(
  (SELECT array_agg(DISTINCT key ORDER BY key) FROM t_rows, LATERAL jsonb_object_keys(row::jsonb) key)
    = ARRAY['created_at','currency','group_id','group_name','last_activity_at','net_balance','other_currency_balances','owner_id'],
  'a group row carries exactly the previous keys plus last_activity_at');

SELECT pg_temp.check(
  (SELECT count(*) FROM t_rows WHERE created_at IS NULL) = 0,
  'created_at is still reported for every group, so an older client keeps working');

ROLLBACK;
