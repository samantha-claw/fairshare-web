-- [DB] Behavioural tests for #662's read: `activity_feed(...)`.
--
-- What this file is for, in the order the failures would hurt:
--
--   * a settlement is ONE row, and it is the latest step's row - not the first, and not three rows;
--   * non-settlement rows are not folded into one NULL group (the collapse key is not
--     `metadata->>'settlement_id'`, which is absent on them);
--   * `as_of` freezes the snapshot: a step written after it cannot move an anchor or enter a page, which
--     is what makes paging a settlement twice impossible;
--   * the keyset `(created_at, id)` covers the whole log with no gap and no repeat;
--   * `_group_id` NULL reads every group the caller can see and nothing else;
--   * a stranger gets 42501, not an empty page.
--
-- Fixture timestamps are assigned explicitly. Every row in this file is written inside one transaction,
-- and `now()` is transaction time - so without the assignment every event would share a timestamp and
-- "the latest step" would be decided by uuid order, which would make the collapse assertion a coin toss
-- rather than a test.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/activity_feed.sql

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', '14141414-1414-1414-1414-141414141401'),  -- owns g1, member of g2
  ('u2', '14141414-1414-1414-1414-141414141402'),  -- member of g1, pays a settlement to u1
  ('u3', '14141414-1414-1414-1414-141414141403'),  -- owns g2 and g3, member of neither g1
  ('u4', '14141414-1414-1414-1414-141414141404'),  -- left g1; their history stays in its log
  ('g1', '14141414-1414-1414-1414-1414141414aa'),
  ('g2', '14141414-1414-1414-1414-1414141414bb'),
  ('g3', '14141414-1414-1414-1414-1414141414cc'),  -- u3's alone; u1 must never see it
  ('e1', '14141414-1414-1414-1414-1414141414ee');

DELETE FROM public.activity_log WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'));
DELETE FROM public.settlements WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.expense_splits WHERE expense_id = (SELECT v FROM t_ids WHERE k='e1');
DELETE FROM public.expenses WHERE id = (SELECT v FROM t_ids WHERE k='e1');
DELETE FROM public.group_members WHERE group_id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'));
DELETE FROM public.groups WHERE id IN (SELECT v FROM t_ids WHERE k IN ('g1','g2','g3'));
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3','u4'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3','u4'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'af1@example.test', '{"username":"feed_u1"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'af2@example.test', '{"username":"feed_u2"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'af3@example.test', '{"username":"feed_u3"}'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'af4@example.test', '{"username":"feed_u4"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'feed_u1', 'Feed U1'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'feed_u2', 'Feed U2'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'feed_u3', 'Feed U3'),
       ((SELECT v FROM t_ids WHERE k='u4'), 'feed_u4', 'Feed U4')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Feed one', (SELECT v FROM t_ids WHERE k='u1'), 'EGP'),
       ((SELECT v FROM t_ids WHERE k='g2'), 'Feed two', (SELECT v FROM t_ids WHERE k='u3'), 'EGP'),
       ((SELECT v FROM t_ids WHERE k='g3'), 'Not yours', (SELECT v FROM t_ids WHERE k='u3'), 'EGP')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u3'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g2'), (SELECT v FROM t_ids WHERE k='u1'), 'member'),
       ((SELECT v FROM t_ids WHERE k='g3'), (SELECT v FROM t_ids WHERE k='u3'), 'owner')
ON CONFLICT DO NOTHING;

INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='g1'), 'Dinner', 100.00, 'EGP',
        (SELECT v FROM t_ids WHERE k='u1'), 'equal', (SELECT v FROM t_ids WHERE k='u1'), current_date)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u1'), 50.00),
       ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u2'), 50.00);

-- Helpers ------------------------------------------------------------------------------------------
CREATE FUNCTION pg_temp.call_as(p_role text, p_uid uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_prev  text := current_setting('role');
  v_state text;
BEGIN
  PERFORM set_config('role', p_role, true);
  IF p_uid IS NULL THEN
    PERFORM set_config('request.jwt.claims', '{}', true);
  ELSE
    PERFORM set_config('request.jwt.claims',
      json_build_object('sub', p_uid, 'role', p_role)::text, true);
  END IF;
  BEGIN
    EXECUTE p_sql;
    v_state := 'ok';
  EXCEPTION WHEN OTHERS THEN
    v_state := SQLSTATE || '|' || SQLERRM;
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

-- The feed as a given user, returning the whole jsonb envelope.
CREATE FUNCTION pg_temp.feed(p_uid uuid, p_group uuid, p_before timestamptz, p_before_id uuid,
                             p_limit int, p_as_of timestamptz) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  v_out jsonb;
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  EXECUTE 'SELECT public.activity_feed($1, $2, $3, $4, $5)'
    INTO v_out USING p_group, p_before, p_before_id, p_limit, p_as_of;
  PERFORM set_config('role', 'none', true);
  RETURN v_out;
END $$;

CREATE FUNCTION pg_temp.row_count(p_feed jsonb) RETURNS int
LANGUAGE sql AS $$ SELECT jsonb_array_length(p_feed->'rows'); $$;

-- Now the events. The settlement takes three steps: u2 asks, u1 approves.
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_s  uuid;
  v_r  text;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u2, format('SELECT public.create_settlement(%L, %L, 10.00)', v_g1, v_u1));
  PERFORM pg_temp.check(v_r = 'ok', 'u2 opens a settlement (' || v_r || ')');
  SELECT id INTO v_s FROM public.settlements WHERE group_id = v_g1 AND from_user = v_u2;
  v_r := pg_temp.call_as('authenticated', v_u1, format('SELECT public.respond_to_settlement(%L, %L)', v_s, 'approve'));
  PERFORM pg_temp.check(v_r = 'ok', 'u1 approves it (' || v_r || ')');

  -- Deterministic timestamps: the settlement's steps in the order they happened, and the other events
  -- around them. Without this every row shares the transaction's `now()`.
  UPDATE public.activity_log al
  SET created_at = CASE al.action::text
        WHEN 'member_added'        THEN '2026-12-20 09:00:00+00'::timestamptz
        WHEN 'expense_added'       THEN '2026-12-20 10:00:00+00'::timestamptz
        WHEN 'settlement_recorded' THEN '2026-12-20 11:00:00+00'::timestamptz
        WHEN 'settlement_initiated' THEN '2026-12-20 11:01:00+00'::timestamptz
        WHEN 'settlement_approved' THEN '2026-12-20 11:02:00+00'::timestamptz
        ELSE al.created_at
      END
  WHERE al.group_id = v_g1;

  UPDATE public.activity_log SET created_at = '2026-12-19 08:00:00+00'::timestamptz
  WHERE group_id = (SELECT v FROM t_ids WHERE k='g2');
  UPDATE public.activity_log SET created_at = '2026-12-18 08:00:00+00'::timestamptz
  WHERE group_id = (SELECT v FROM t_ids WHERE k='g3');
END $$;

-- 1. One settlement, one row, and it is the latest step ---------------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_f  jsonb;
  v_settlement_rows int;
  v_anchor jsonb;
BEGIN
  v_f := pg_temp.feed(v_u1, v_g1, NULL, NULL, 50, NULL);

  SELECT count(*) INTO v_settlement_rows
  FROM jsonb_array_elements(v_f->'rows') r
  WHERE r->>'settlement_id' IS NOT NULL;
  PERFORM pg_temp.check(v_settlement_rows = 1,
    'three settlement steps come back as one row (got ' || v_settlement_rows || ')');

  SELECT r INTO v_anchor
  FROM jsonb_array_elements(v_f->'rows') r
  WHERE r->>'settlement_id' IS NOT NULL;
  PERFORM pg_temp.check(v_anchor->>'action' = 'settlement_approved',
    'the anchor is the latest step, not the first (got ' || (v_anchor->>'action') || ')');
  PERFORM pg_temp.check((v_anchor->>'created_at')::timestamptz = '2026-12-20 11:02:00+00'::timestamptz,
    'and it carries the anchor row''s own timestamp');

  -- The non-settlement rows are each still their own row: one expense, two member_added.
  PERFORM pg_temp.check(
    (SELECT count(*) FROM jsonb_array_elements(v_f->'rows') r
      WHERE r->>'action' IN ('expense_added','member_added')) = 3,
    'non-settlement rows are not folded together (3 expected: 1 expense, 2 member_added)');

  PERFORM pg_temp.check(
    (SELECT bool_and(r->>'group_name' = 'Feed one') FROM jsonb_array_elements(v_f->'rows') r),
    'every row carries its group name');
  PERFORM pg_temp.check(
    (SELECT (r->'metadata'->>'amount') IS NOT NULL FROM jsonb_array_elements(v_f->'rows') r
      WHERE r->>'action' = 'expense_added'),
    'metadata comes back verbatim, with the amount the row was written with');
END $$;

-- 2. as_of freezes the snapshot, in both directions --------------------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_as_of timestamptz := '2026-12-20 12:00:00+00'::timestamptz;
  v_settlement uuid;
  v_f jsonb;
  v_anchor jsonb;
BEGIN
  SELECT (r->>'settlement_id')::uuid INTO v_settlement
  FROM jsonb_array_elements(pg_temp.feed(v_u1, v_g1, NULL, NULL, 50, NULL)->'rows') r
  WHERE r->>'settlement_id' IS NOT NULL;

  -- A later step for the same settlement, written after the snapshot.
  INSERT INTO public.activity_log (group_id, user_id, action, metadata, created_at)
  VALUES (v_g1, v_u2, 'settlement_rejected',
          jsonb_build_object('settlement_id', v_settlement, 'amount', 10.00, 'type', 'settlement'),
          '2026-12-20 12:30:00+00'::timestamptz);

  -- Bounded to the snapshot: the anchor is still the approval, and the later step is not in the page.
  v_f := pg_temp.feed(v_u1, v_g1, NULL, NULL, 50, v_as_of);
  SELECT r INTO v_anchor FROM jsonb_array_elements(v_f->'rows') r WHERE r->>'settlement_id' IS NOT NULL;
  PERFORM pg_temp.check(v_anchor->>'action' = 'settlement_approved',
    'as_of keeps the anchor where the first page saw it (got ' || (v_anchor->>'action') || ')');
  PERFORM pg_temp.check(
    NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_f->'rows') r WHERE r->>'action' = 'settlement_rejected'),
    'a row written after as_of is not in the page');
  PERFORM pg_temp.check((v_f->>'as_of')::timestamptz = v_as_of,
    'and the snapshot comes back so the next page can pass it in');

  -- Unbounded: the same settlement now anchors on the later step. This is the pair that proves the
  -- assertion above is about the snapshot and not about the collapse being unable to move.
  v_f := pg_temp.feed(v_u1, v_g1, NULL, NULL, 50, NULL);
  SELECT r INTO v_anchor FROM jsonb_array_elements(v_f->'rows') r WHERE r->>'settlement_id' IS NOT NULL;
  PERFORM pg_temp.check(v_anchor->>'action' = 'settlement_rejected',
    'without as_of the anchor moves to the new step (got ' || (v_anchor->>'action') || ')');

  DELETE FROM public.activity_log WHERE created_at = '2026-12-20 12:30:00+00'::timestamptz;
END $$;

-- 3. Keyset: no gap, no repeat, and a settlement cannot come back on page two ------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_as_of timestamptz := '2026-12-20 12:00:00+00'::timestamptz;
  v_all jsonb;
  v_p1 jsonb;
  v_p2 jsonb;
  v_last_ts timestamptz;
  v_last_id uuid;
  v_settlement uuid;
  v_total int;
BEGIN
  v_all := pg_temp.feed(v_u1, v_g1, NULL, NULL, 50, v_as_of);
  v_total := pg_temp.row_count(v_all);
  PERFORM pg_temp.check(v_total = 4, 'the fixture has four rows at this snapshot (got ' || v_total || ')');

  v_p1 := pg_temp.feed(v_u1, v_g1, NULL, NULL, 2, v_as_of);
  PERFORM pg_temp.check(pg_temp.row_count(v_p1) = 2, 'page one is full');
  v_last_ts := ((v_p1->'rows'->1)->>'created_at')::timestamptz;
  v_last_id := ((v_p1->'rows'->1)->>'id')::uuid;
  SELECT (r->>'settlement_id')::uuid INTO v_settlement
  FROM jsonb_array_elements(v_p1->'rows') r WHERE r->>'settlement_id' IS NOT NULL;

  -- The reader is halfway through, and the settlement takes another step. With as_of this cannot
  -- change the page boundary; without it, the settlement would reappear with a fresh anchor.
  INSERT INTO public.activity_log (group_id, user_id, action, metadata, created_at)
  VALUES (v_g1, v_u2, 'settlement_rejected',
          jsonb_build_object('settlement_id', v_settlement, 'amount', 10.00, 'type', 'settlement'),
          '2026-12-20 12:30:00+00'::timestamptz);

  v_p2 := pg_temp.feed(v_u1, v_g1, v_last_ts, v_last_id, 2, v_as_of);
  PERFORM pg_temp.check(
    NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_p2->'rows') r WHERE r->>'id' = (v_p1->'rows'->0->>'id')),
    'page two does not repeat page one''s first row');
  PERFORM pg_temp.check(
    NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_p2->'rows') r WHERE r->>'settlement_id' IS NOT NULL),
    'the settlement does not come back on page two after taking a new step');
  PERFORM pg_temp.check(
    (SELECT count(*) FROM (
       SELECT jsonb_array_elements(v_p1->'rows')->>'id'
       UNION ALL
       SELECT jsonb_array_elements(v_p2->'rows')->>'id'
     ) s) = 4,
    'the two pages cover the log exactly once');

  DELETE FROM public.activity_log WHERE created_at = '2026-12-20 12:30:00+00'::timestamptz;
END $$;

-- 4. Across groups, and only the caller's ------------------------------------------------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_g3 uuid := (SELECT v FROM t_ids WHERE k='g3');
  v_f jsonb;
  v_r text;
BEGIN
  v_f := pg_temp.feed(v_u1, NULL, NULL, NULL, 50, NULL);
  PERFORM pg_temp.check(
    (SELECT count(DISTINCT r->>'group_id') FROM jsonb_array_elements(v_f->'rows') r) = 2,
    'a null group reads both of u1''s groups');
  PERFORM pg_temp.check(
    NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_f->'rows') r WHERE r->>'group_id' = v_g3::text),
    'and nothing from the group u1 is not in');

  -- A stranger gets a sentence, not a silent empty page.
  v_r := pg_temp.call_as('authenticated', v_u3, format('SELECT public.activity_feed(%L, NULL, NULL, 20, NULL)', v_g1));
  PERFORM pg_temp.check(v_r LIKE '42501|%', 'a non-member is refused (' || v_r || ')');

  v_r := pg_temp.call_as('anon', NULL, 'SELECT public.activity_feed(NULL, NULL, NULL, 20, NULL)');
  PERFORM pg_temp.check(v_r LIKE '42501|%' OR v_r LIKE '42501|%' OR v_r LIKE '%permission denied%',
    'an anonymous caller gets nothing (' || v_r || ')');
END $$;

-- 5. The limit is clamped, and an empty page is an empty array, not a missing key ---------------------
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_f jsonb;
BEGIN
  PERFORM pg_temp.check(pg_temp.row_count(pg_temp.feed(v_u1, v_g1, NULL, NULL, 0, NULL)) = 1,
    'a limit of 0 is raised to 1 rather than returning nothing');
  PERFORM pg_temp.check(pg_temp.row_count(pg_temp.feed(v_u1, v_g1, NULL, NULL, 1000, NULL)) <= 100,
    'a limit above the ceiling is cut to 100');

  v_f := pg_temp.feed(v_u1, v_g1, '2026-01-01 00:00:00+00'::timestamptz, '14141414-1414-1414-1414-1414141414ff'::uuid, 20, NULL);
  PERFORM pg_temp.check(jsonb_typeof(v_f->'rows') = 'array' AND pg_temp.row_count(v_f) = 0,
    'a cursor past the end returns an empty array, not null');
  PERFORM pg_temp.check((v_f->>'as_of') IS NOT NULL,
    'and still carries a snapshot for the client to keep');
END $$;

-- 6. A half-built cursor raises instead of reporting the end of the feed ---------------------------------
-- This is the call API found: `_before` without `_before_id` used to fall through the row comparison to
-- NULL, match nothing, and return `{as_of, rows: []}` - indistinguishable from "you have reached the
-- end". The assertion is that it raises, with a code the app can tell apart from an auth failure.
DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_r text;
BEGIN
  v_r := pg_temp.call_as('authenticated', v_u1,
    format('SELECT public.activity_feed(%L, %L, NULL, 20, NULL)', v_g1, '2026-12-20 11:02:00+00'));
  PERFORM pg_temp.check(v_r LIKE '22023|%',
    'a timestamp without an id raises rather than ending the feed (' || v_r || ')');

  v_r := pg_temp.call_as('authenticated', v_u1,
    format('SELECT public.activity_feed(%L, NULL, %L, 20, NULL)', v_g1, '14141414-1414-1414-1414-1414141414ff'));
  PERFORM pg_temp.check(v_r LIKE '22023|%',
    'an id without a timestamp raises too (' || v_r || ')');

  -- And the well-formed pair still works, so the guard is about the half-built cursor and not cursors.
  v_r := pg_temp.call_as('authenticated', v_u1,
    format('SELECT public.activity_feed(%L, %L, %L, 20, NULL)', v_g1, '2026-12-20 11:02:00+00', '14141414-1414-1414-1414-1414141414ff'));
  PERFORM pg_temp.check(v_r = 'ok', 'a cursor with both halves is accepted (' || v_r || ')');
END $$;

-- 7. A former member's historical rows still resolve their group's name ------------------------------
-- The failure this guards: the group name is a LEFT JOIN onto `groups`, and `groups_select` is
-- `owner_id = auth.uid() OR was_member_of(id, auth.uid())`. If that ever narrowed to active membership,
-- or the join were gated on it, the join would return NULL for a member who left and every one of their
-- historical rows would render with a blank group - no error, just a missing line. So the fixture is a
-- member who has left, reading a log they are still allowed to read.
DO $$
DECLARE
  v_u4 uuid := (SELECT v FROM t_ids WHERE k='u4');
  v_g1 uuid := (SELECT v FROM t_ids WHERE k='g1');
  v_f  jsonb;
BEGIN
  INSERT INTO public.group_members (group_id, user_id, role, joined_at, left_at)
  VALUES (v_g1, v_u4, 'member', '2026-12-01 00:00:00+00', '2026-12-15 00:00:00+00')
  ON CONFLICT DO NOTHING;

  INSERT INTO public.activity_log (group_id, user_id, action, metadata, created_at)
  VALUES (v_g1, v_u4, 'member_added',
          jsonb_build_object('member_id', v_u4, 'member_username', 'feed_u4'),
          '2026-12-01 00:00:00+00'::timestamptz);

  PERFORM pg_temp.check(
    EXISTS (SELECT 1 FROM public.group_members
             WHERE group_id = v_g1 AND user_id = v_u4 AND left_at IS NOT NULL),
    'the fixture member has left the group');

  v_f := pg_temp.feed(v_u4, v_g1, NULL, NULL, 50, NULL);
  PERFORM pg_temp.check(pg_temp.row_count(v_f) >= 1,
    'a former member still reads the group''s log (got ' || pg_temp.row_count(v_f) || ' rows)');
  PERFORM pg_temp.check(
    (SELECT bool_and(coalesce(r->>'group_name', '') <> '') FROM jsonb_array_elements(v_f->'rows') r),
    'and every row still resolves its group name - a null here is the blank-group bug');
  PERFORM pg_temp.check(
    (SELECT bool_and(r->>'group_name' = 'Feed one') FROM jsonb_array_elements(v_f->'rows') r),
    'the name is the group''s, not an empty string from a join that found no row');

  -- The cross-group read, which is the surface the page actually calls, and where a former member's
  -- groups have to appear alongside their current ones.
  v_f := pg_temp.feed(v_u4, NULL, NULL, NULL, 50, NULL);
  PERFORM pg_temp.check(
    (SELECT bool_and(coalesce(r->>'group_name', '') <> '') FROM jsonb_array_elements(v_f->'rows') r)
      AND pg_temp.row_count(v_f) >= 1,
    'the cross-group read names the group too');
END $$;

ROLLBACK;
