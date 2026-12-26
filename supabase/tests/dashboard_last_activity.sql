-- [API] Behavioural test for #171: the dashboard reader reports when each group was last used, so the
-- range selector can filter on activity rather than on creation date.
--
-- What only the database can say. `get_dashboard_data()` now returns `last_activity_at` per group - the
-- greatest of that group's newest expense and newest settlement, NULL when it has neither. Two claims
-- are worth a fixture, and neither can be checked from the client:
--
--   1. The date is real. The tempting client-side version derives activity from `recent_expenses`, the
--      same RPC's other list, which is capped in the function (`ORDER BY e.created_at DESC LIMIT 8`). A
--      group whose only activity fell off the end of that list would then vanish from the dashboard -
--      the same defect as filtering on creation date, with a longer fuse. So the fixture builds exactly
--      that group: one settlement three days old, no expenses at all, and sixty newer expenses in
--      another group. If `last_activity_at` ever starts coming from the list, this file fails on the
--      first assertion and the row's absence from `recent_expenses` says why.
--
--   2. Absent activity is NULL rather than the creation date. `created_at` under this name would list a
--      brand-new empty group under any window wide enough to hold its age, which is the second
--      consequence #171 names. The fallback to `created_at` belongs to the ordering below and to a
--      client reading a payload that predates the field - not to the field's value.
--
-- What this file cannot say: which groups the dashboard actually lists. That is `lib/dashboard-range.ts`,
-- pinned by tests/dashboard-range.test.ts.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/dashboard_last_activity.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job, after `supabase db reset`, so this runs
-- against the real chain rather than a hand-built schema. Everything runs inside one transaction and
-- rolls back, so it leaves nothing behind.

\set ON_ERROR_STOP on
BEGIN;

-- Fixtures ----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', 'c1111111-1111-1111-1111-111111111111'),  -- owner of every group, paid every expense
  ('u2', 'c2222222-2222-2222-2222-222222222222'),  -- member, owes half of the one expense
  ('g_busy', 'c4444444-4444-4444-4444-444444444444'),     -- 60 expenses in the last 60 hours
  ('g_spent', 'c5555555-5555-5555-5555-555555555555'),    -- one expense 2 days ago
  ('g_settled', 'c6666666-6666-6666-6666-666666666666'),  -- one settlement 3 days ago, no expenses
  ('g_empty', 'c7777777-7777-7777-7777-777777777777'),    -- created yesterday, never used
  ('g_settle2', 'caaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),  -- a settlement whose two timestamps differ
  ('e_one', 'c8888888-8888-8888-8888-888888888888'),      -- the 2-day-old expense in g_spent
  ('s_one', 'c9999999-9999-9999-9999-999999999999'),      -- the 3-day-old settlement in g_settled
  ('s_two', 'cbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');      -- recorded 5 days ago, settled 1 day ago

DELETE FROM public.settlements WHERE id = (SELECT v FROM t_ids WHERE k='s_one');
DELETE FROM public.expense_splits WHERE expense_id IN (
  SELECT id FROM public.expenses WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g_busy','g_spent','g_settled','g_empty','g_settle2'))
);
DELETE FROM public.expenses WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g_busy','g_spent','g_settled','g_empty','g_settle2'));
DELETE FROM public.group_members WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g_busy','g_spent','g_settled','g_empty','g_settle2'));
DELETE FROM public.groups WHERE id IN (SELECT v FROM t_ids WHERE k IN ('g_busy','g_spent','g_settled','g_empty','g_settle2'));
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'la_u1@example.test', '{"username":"la_user_one"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'la_u2@example.test', '{"username":"la_user_two"}')
ON CONFLICT (id) DO NOTHING;

-- handle_new_user has already made these rows, so the display names are set rather than inserted.
INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'la_user_one', 'User One'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'la_user_two', 'User Two')
ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name;

-- Four of the five groups are a year old. Only their activity is recent, which is the whole point: under
-- the old filter every one of them was invisible in the default range. Their creation dates are a day
-- apart rather than identical, because section 4 asserts the list order and identical timestamps would
-- leave that order undetermined.
INSERT INTO public.groups (id, name, owner_id, currency, created_at)
VALUES ((SELECT v FROM t_ids WHERE k='g_busy'), 'Busy since forever', (SELECT v FROM t_ids WHERE k='u1'), 'USD',
        now() - interval '400 days'),
       ((SELECT v FROM t_ids WHERE k='g_spent'), 'Spent two days ago', (SELECT v FROM t_ids WHERE k='u1'), 'USD',
        now() - interval '401 days'),
       ((SELECT v FROM t_ids WHERE k='g_settled'), 'Settled three days ago', (SELECT v FROM t_ids WHERE k='u1'), 'USD',
        now() - interval '402 days'),
       ((SELECT v FROM t_ids WHERE k='g_empty'), 'Created yesterday, unused', (SELECT v FROM t_ids WHERE k='u1'), 'USD',
        now() - interval '1 day'),
       ((SELECT v FROM t_ids WHERE k='g_settle2'), 'Settled five days ago', (SELECT v FROM t_ids WHERE k='u1'), 'USD',
        now() - interval '403 days')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.group_members (group_id, user_id, role)
-- The cast is not decoration, and it is the narrow kind. `group_members.role` is the `group_role` enum. A
-- bare literal in an INSERT ... SELECT is fine - it stays unknown-typed and is coerced to the column's
-- type - but a CASE expression's branches are `text`, so the CASE as a whole is `text`, and text has no
-- assignment cast to an enum: `column "role" is of type group_role but expression is of type text`.
-- Proved on a scratch Postgres 14 with these exact statements rather than reasoned about.
SELECT g.v, m.v, (CASE WHEN m.k = 'u1' THEN 'owner' ELSE 'member' END)::public.group_role
FROM t_ids g, t_ids m
WHERE g.k IN ('g_busy','g_spent','g_settled','g_empty','g_settle2') AND m.k IN ('u1','u2')
ON CONFLICT DO NOTHING;

-- Sixty expenses in the last sixty hours. This is what pushes any older activity off the end of
-- `recent_expenses`, whose cap is 8 - so a client deriving activity from that list cannot see g_settled
-- at all.
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date, created_at)
-- The spacing is the fixture's arithmetic, not decoration. `recent_expenses` is the eight newest
-- expenses across the caller's groups, so seven fillers inside 48 hours plus the one two-day-old expense
-- in g_spent fill exactly those eight - which is what lets section 3 assert that the two-day-old row is
-- still visible while the settlement-only group's activity is not. An earlier version put all sixty
-- fillers inside 60 hours and pushed g_spent out of the list, which failed CI on the Migrations job.
SELECT gen_random_uuid(), (SELECT v FROM t_ids WHERE k='g_busy'), 'Filler ' || i, 10.00, 'USD',
       (SELECT v FROM t_ids WHERE k='u1'), 'equal', (SELECT v FROM t_ids WHERE k='u1'),
       (now() - (CASE WHEN i <= 7 THEN (i || ' hours')::interval
                      ELSE ((i + 42) || ' hours')::interval END))::date,
       now() - (CASE WHEN i <= 7 THEN (i || ' hours')::interval
                     ELSE ((i + 42) || ' hours')::interval END)
FROM generate_series(1, 60) AS i;

INSERT INTO public.expense_splits (expense_id, user_id, amount)
SELECT e.id, (SELECT v FROM t_ids WHERE k='u1'), 10.00
FROM public.expenses e
WHERE e.group_id = (SELECT v FROM t_ids WHERE k='g_busy');

-- The one expense in g_spent, two days old, split between the two members.
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date, created_at)
VALUES ((SELECT v FROM t_ids WHERE k='e_one'), (SELECT v FROM t_ids WHERE k='g_spent'), 'Two days ago', 100.00, 'USD',
        (SELECT v FROM t_ids WHERE k='u1'), 'equal', (SELECT v FROM t_ids WHERE k='u1'),
        (now() - interval '2 days')::date, now() - interval '2 days')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e_one'), (SELECT v FROM t_ids WHERE k='u1'), 60.00),
       ((SELECT v FROM t_ids WHERE k='e_one'), (SELECT v FROM t_ids WHERE k='u2'), 40.00);

-- The settlement-only group. No expenses at all, ever: its only activity is this row.
INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, created_by, created_at, settled_at, status)
VALUES ((SELECT v FROM t_ids WHERE k='s_one'), (SELECT v FROM t_ids WHERE k='g_settled'),
        (SELECT v FROM t_ids WHERE k='u2'), (SELECT v FROM t_ids WHERE k='u1'), 40.00,
        (SELECT v FROM t_ids WHERE k='u2'), now() - interval '3 days', now() - interval '3 days', 'completed')
ON CONFLICT (id) DO NOTHING;

-- A settlement whose two timestamps are deliberately apart, and straddle the seven-day window: raised
-- twenty days ago, completed sixty hours ago. Nothing else in this file can tell `max(created_at)` from
-- the settlement's effective date, and the two disagree about whether this group was used this week -
-- which is the case the choice is about. A reader taking `created_at` puts this group's last activity
-- twenty days back, outside a seven-day window, on the day the money actually moved.
INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, created_by, created_at, settled_at, status)
VALUES ((SELECT v FROM t_ids WHERE k='s_two'), (SELECT v FROM t_ids WHERE k='g_settle2'),
        (SELECT v FROM t_ids WHERE k='u2'), (SELECT v FROM t_ids WHERE k='u1'), 10.00,
        (SELECT v FROM t_ids WHERE k='u2'), now() - interval '20 days', now() - interval '60 hours', 'completed')
ON CONFLICT (id) DO NOTHING;

-- Helpers -----------------------------------------------------------------------------------------
CREATE FUNCTION pg_temp.call_as(p_role text, p_uid uuid, p_fn text, p_args text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  v_prev text := current_setting('role');
  v_out  jsonb;
BEGIN
  PERFORM set_config('role', p_role, true);
  IF p_uid IS NULL THEN
    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM set_config('request.jwt.claims', '{}', true);
  ELSE
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', p_role)::text, true);
  END IF;
  BEGIN
    EXECUTE format('SELECT to_jsonb(%s(%s))', p_fn, p_args) INTO v_out;
  EXCEPTION WHEN OTHERS THEN
    v_out := to_jsonb(SQLSTATE || '|' || SQLERRM);
  END;
  PERFORM set_config('role', v_prev, true);
  RETURN v_out;
END $$;

CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

GRANT EXECUTE ON FUNCTION pg_temp.call_as(text, uuid, text, text) TO authenticated, anon;
GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated, anon;

-- 1. the field is the group's newest activity -----------------------------------------------------
DO $$
DECLARE
  v_uid  uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_r    jsonb;
  v_row  jsonb;
  v_settled jsonb;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_uid, 'public.get_dashboard_data', '');
  PERFORM pg_temp.check(jsonb_typeof(v_r -> 'groups') = 'array', 'the dashboard returns a group list');
  PERFORM pg_temp.check(jsonb_array_length(v_r -> 'groups') = 5, 'all five groups are listed, none filtered here');

  SELECT value INTO v_settled FROM jsonb_array_elements(v_r -> 'groups') AS g(value)
   WHERE (value ->> 'group_id')::uuid = (SELECT v FROM t_ids WHERE k='g_settled');

  PERFORM pg_temp.check(
    v_settled ? 'last_activity_at',
    'a group row carries last_activity_at at all (#171)');

  PERFORM pg_temp.check(
    (v_settled ->> 'last_activity_at')::timestamptz
      = (SELECT created_at FROM public.settlements WHERE id = (SELECT v FROM t_ids WHERE k='s_one')),
    'and for a group whose only activity is a settlement, it is that settlement''s timestamp');

  SELECT value INTO v_row FROM jsonb_array_elements(v_r -> 'groups') AS g(value)
   WHERE (value ->> 'group_id')::uuid = (SELECT v FROM t_ids WHERE k='g_spent');
  PERFORM pg_temp.check(
    (v_row ->> 'last_activity_at')::timestamptz
      = (SELECT created_at FROM public.expenses WHERE id = (SELECT v FROM t_ids WHERE k='e_one')),
    'a group whose newest activity is an expense reports the expense''s timestamp');

  SELECT value INTO v_row FROM jsonb_array_elements(v_r -> 'groups') AS g(value)
   WHERE (value ->> 'group_id')::uuid = (SELECT v FROM t_ids WHERE k='g_busy');
  PERFORM pg_temp.check(
    (v_row ->> 'last_activity_at')::timestamptz
      = (SELECT max(created_at) FROM public.expenses WHERE group_id = (SELECT v FROM t_ids WHERE k='g_busy')),
    'a group with sixty expenses reports the newest one, not the first');

  -- The settlement's two timestamps are twenty days and sixty hours back in this fixture, so this
  -- assertion separates the effective date from `created_at` rather than agreeing with whichever the
  -- code happens to use. Against `max(created_at)` it fails by seventeen days, not by a rounding.
  SELECT value INTO v_row FROM jsonb_array_elements(v_r -> 'groups') AS g(value)
   WHERE (value ->> 'group_id')::uuid = (SELECT v FROM t_ids WHERE k='g_settle2');
  PERFORM pg_temp.check(
    (v_row ->> 'last_activity_at')::timestamptz
      = (SELECT settled_at FROM public.settlements WHERE id = (SELECT v FROM t_ids WHERE k='s_two')),
    'a settlement reports when it took effect, not when it was raised');
  PERFORM pg_temp.check(
    (v_row ->> 'last_activity_at')::timestamptz
      <> (SELECT created_at FROM public.settlements WHERE id = (SELECT v FROM t_ids WHERE k='s_two')),
    'and the two are twenty days apart here, so this cannot pass by coincidence');
  PERFORM pg_temp.check(
    (v_row ->> 'last_activity_at')::timestamptz > now() - interval '7 days',
    'the effective date is inside a seven-day window while the proposal date is outside it, which is '
    || 'the difference between this group being on the dashboard this week and not');
END $$;

-- 2. a group that was never used has no activity, and that is not its creation date -----------------
DO $$
DECLARE
  v_uid uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_r   jsonb;
  v_row jsonb;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_uid, 'public.get_dashboard_data', '');
  SELECT value INTO v_row FROM jsonb_array_elements(v_r -> 'groups') AS g(value)
   WHERE (value ->> 'group_id')::uuid = (SELECT v FROM t_ids WHERE k='g_empty');

  PERFORM pg_temp.check(v_row ? 'last_activity_at', 'the key is present on an unused group too');
  PERFORM pg_temp.check(
    v_row -> 'last_activity_at' = 'null'::jsonb,
    'and it is NULL: a group created yesterday with nothing in it has no activity to report');

  PERFORM pg_temp.check(
    (v_row ->> 'created_at')::timestamptz = (SELECT created_at FROM public.groups WHERE id = (SELECT v FROM t_ids WHERE k='g_empty')),
    'while created_at is still reported unchanged beside it, which is what a client falls back to');

  -- The distinction that makes NULL the right answer rather than a missing value: the key exists on
  -- every row, so a client can tell "never used" from "payload predates the field".
  PERFORM pg_temp.check(
    (SELECT count(*) FROM jsonb_array_elements(v_r -> 'groups') AS g(value)
      WHERE NOT (value ? 'last_activity_at')) = 0,
    'every group row carries the key, so absent and null cannot be confused');
END $$;

-- 3. the date cannot have come from recent_expenses ------------------------------------------------
DO $$
DECLARE
  v_uid uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_r   jsonb;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_uid, 'public.get_dashboard_data', '');

  PERFORM pg_temp.check(
    jsonb_array_length(v_r -> 'recent_expenses') = 8,
    'the recent list is capped at 8, which is why it cannot be the source of a group''s last activity');

  PERFORM pg_temp.check(
    (SELECT count(*) FROM jsonb_array_elements(v_r -> 'recent_expenses') AS e(value)
      WHERE (value ->> 'group_id')::uuid = (SELECT v FROM t_ids WHERE k='g_settled')) = 0,
    'the settlement-only group has no row in that list at all, so a client deriving activity from it '
    || 'would report this group as never used - the defect this migration exists to avoid');

  PERFORM pg_temp.check(
    (SELECT count(*) FROM jsonb_array_elements(v_r -> 'recent_expenses') AS e(value)
      WHERE (value ->> 'group_id')::uuid = (SELECT v FROM t_ids WHERE k='g_spent')) = 1,
    'while the group with a two-day-old expense does appear there, so the cap is not hiding everything');
END $$;

-- 4. the list still reads newest group first ------------------------------------------------------
DO $$
DECLARE
  v_uid uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_r   jsonb;
  v_order uuid[];
BEGIN
  v_r := pg_temp.call_as('authenticated', v_uid, 'public.get_dashboard_data', '');
  SELECT array_agg((value ->> 'group_id')::uuid) INTO v_order
  FROM jsonb_array_elements(v_r -> 'groups') AS g(value);

  -- Creation order, and deliberately not activity order: #171 changes which groups the range lists, not
  -- the order they are listed in, and sorting by `last_activity_at` would reorder the list the profile
  -- page and the dashboard's fallback currency read - a different change that nothing here covers. So
  -- the newest group comes first (created yesterday) and the four year-old ones follow by their own
  -- creation dates, one day apart. If someone later sorts by activity, this assertion is what fails.
  PERFORM pg_temp.check(
    v_order = ARRAY[
      (SELECT v FROM t_ids WHERE k='g_empty'),
      (SELECT v FROM t_ids WHERE k='g_busy'),
      (SELECT v FROM t_ids WHERE k='g_spent'),
      (SELECT v FROM t_ids WHERE k='g_settled'),
      (SELECT v FROM t_ids WHERE k='g_settle2')
    ],
    'groups come back newest-created first, which is the order #171 deliberately leaves alone');
END $$;

ROLLBACK;
