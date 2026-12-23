-- [DB] Behavioural tests for #449: a notification carries its own parameters, and the sentence it
-- already stores is unchanged.
--
-- The problem this pins shut: every notification stores a finished English sentence in `title` and
-- `message`, and the client renders it verbatim, so an Arabic reader gets an English sentence inside a
-- right-to-left paragraph. Nothing on the row said what the sentence was about, so nothing could
-- rewrite it in the reader's language.
--
-- What this file asserts, in order:
--   1. `notifications.params` exists, is jsonb, is NOT NULL, and defaults to an empty object - that
--      default is what marks a row as written before the cutover;
--   2. all five notification triggers still carry their search_path pin, because this migration
--      rewrote them and a bare CREATE OR REPLACE would have dropped it;
--   3. the object check bites: a notification cannot store params that are not a JSON object - and
--      it is asserted by name first, so a missing constraint is reported as a missing constraint
--      rather than as whatever the probe insert fails on next;
--   4. an expense split writes `expense_added` with the payer, the expense name, the group, the
--      currency and the member's share, and the share in params is the same text the message shows;
--   5. a settlement writes `settlement_requested` with the sender, the amount, the currency and the
--      group name;
--   6. a new member writes `member_added` with the group's real name and id;
--   7. the two friend-request sentences are distinguishable by `params.event` even though they share
--      one `type` - which is the reason the variant exists;
--   8. a row inserted with no params at all keeps `{}` and keeps its stored message, which is the row
--      the client renders from `title`/`message` exactly as it does today.
--
-- WHAT THIS FILE CANNOT DO: prove what the client renders. It pins the data the client resolves a
-- sentence from; the catalog lookup and its fallback are the app's, and a jsdom test is where they
-- belong.
--
-- Proven able to bite: with the migration rolled back, section 1 fails on the missing column, section 3
-- reports the five triggers unpinned only if a rewrite dropped the clause, and sections 4-7 fail
-- because the triggers no longer write `params`.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/notification_params.sql
--
-- CI runs every file in supabase/tests/ in the Migrations job. The whole file runs in one transaction
-- and rolls back, so it leaves nothing behind.

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', 'aa111111-1111-4111-8111-111111111111'),  -- pays the expense, sends the settlement
  ('u2', 'aa222222-2222-4222-8222-222222222222'),  -- owes half, receives the settlement
  ('u3', 'aa333333-3333-4333-8333-333333333333'),  -- added to the group later
  ('g1', 'aa444444-4444-4444-8444-444444444444'),
  ('e1', 'aa555555-5555-4555-8555-555555555555'),  -- 100.00 EGP, split 50/50
  ('s1', 'aa666666-6666-4666-8666-666666666666'),  -- 25.00 EGP, pending
  ('f1', 'aa777777-7777-4777-8777-777777777777');  -- friendship, pending then accepted

-- Clean-up in dependency order, so a previous run of this file leaves nothing that breaks the next.
DELETE FROM public.notifications  WHERE user_id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3'));
DELETE FROM public.activity_log   WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.settlements    WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.expense_splits WHERE expense_id = (SELECT v FROM t_ids WHERE k='e1');
DELETE FROM public.expenses       WHERE id = (SELECT v FROM t_ids WHERE k='e1');
DELETE FROM public.group_members  WHERE group_id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.groups         WHERE id = (SELECT v FROM t_ids WHERE k='g1');
DELETE FROM public.friendships    WHERE id = (SELECT v FROM t_ids WHERE k='f1');
DELETE FROM public.profiles       WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3'));
DELETE FROM auth.users            WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3'));

-- 1. The column's shape -----------------------------------------------------------------------------
DO $$
DECLARE
  v_type     text;
  v_nullable text;
  v_default  text;
BEGIN
  SELECT c.data_type, c.is_nullable, c.column_default
    INTO v_type, v_nullable, v_default
    FROM information_schema.columns c
   WHERE c.table_schema = 'public' AND c.table_name = 'notifications' AND c.column_name = 'params';

  IF NOT FOUND THEN
    RAISE EXCEPTION '#449: public.notifications.params does not exist, so no notification can carry its facts';
  END IF;

  IF v_type <> 'jsonb' THEN
    RAISE EXCEPTION '#449: notifications.params is %, not jsonb', v_type;
  END IF;

  IF v_nullable <> 'NO' THEN
    RAISE EXCEPTION '#449: notifications.params is nullable, so "written before the cutover" cannot be told apart from "no value"';
  END IF;

  IF v_default IS NULL OR v_default NOT LIKE '''{}''%' THEN
    RAISE EXCEPTION '#449: notifications.params defaults to %, not an empty object, so a row written without params is not marked as a legacy row', v_default;
  END IF;

  -- Named here as well as exercised below: when the check is missing, the behavioural block below
  -- would otherwise report whatever the insert fails on next, which is not the thing that broke.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.notifications'::regclass
       AND conname = 'notifications_params_object'
  ) THEN
    RAISE EXCEPTION '#449: the notifications_params_object check is missing, so params can hold any JSON value';
  END IF;
END
$$;

-- 2. The five rewritten triggers are still pinned ----------------------------------------------------
DO $$
DECLARE
  v_count   integer;
  v_missing text;
BEGIN
  SELECT count(*) INTO v_count
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname IN (
       'trg_notify_expense_split',
       'trg_notify_friend_accepted',
       'trg_notify_friend_request',
       'trg_notify_member_added',
       'trg_notify_settlement_created'
     );

  IF v_count <> 5 THEN
    RAISE EXCEPTION '#449: expected the five notification triggers to exist, found %', v_count;
  END IF;

  SELECT string_agg(p.proname, ', ' ORDER BY p.proname) INTO v_missing
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname IN (
       'trg_notify_expense_split',
       'trg_notify_friend_accepted',
       'trg_notify_friend_request',
       'trg_notify_member_added',
       'trg_notify_settlement_created'
     )
     AND NOT EXISTS (
       SELECT 1 FROM unnest(COALESCE(p.proconfig, ARRAY[]::text[])) AS c
        WHERE c LIKE 'search_path=%public%pg_temp%'
     );

  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION '#449: these SECURITY DEFINER triggers lost their (public, pg_temp) search_path pin when they were rewritten: %', v_missing;
  END IF;
END
$$;

-- Fixtures ------------------------------------------------------------------------------------------
INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'nparam_u1@example.test', '{"username":"nparam_u1"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'nparam_u2@example.test', '{"username":"nparam_u2"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'nparam_u3@example.test', '{"username":"nparam_u3"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'nparam_u1', 'Param U1'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'nparam_u2', 'Param U2'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'nparam_u3', 'Param U3')
-- handle_new_user already created these profiles from raw_user_meta_data, with no display name, so
-- the insert has to land on the existing row rather than skip it.
ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name;

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), 'Params group', (SELECT v FROM t_ids WHERE k='u1'), 'EGP')
ON CONFLICT (id) DO NOTHING;

-- The creator's own membership row fires the member_added trigger too; section 6 asserts the row that
-- belongs to u3 below, so the count of rows per user is what matters, not the fact that one exists.
INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u2'), 'member')
ON CONFLICT DO NOTHING;

INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='g1'), 'Dinner', 100.00, 'EGP',
        (SELECT v FROM t_ids WHERE k='u1'), 'equal', (SELECT v FROM t_ids WHERE k='u1'), current_date)
ON CONFLICT (id) DO NOTHING;

-- The splits are what fire the expense notification: u2's row is the one under test, and the payer's
-- own row is skipped by the trigger on purpose.
INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u1'), 50.00),
       ((SELECT v FROM t_ids WHERE k='e1'), (SELECT v FROM t_ids WHERE k='u2'), 50.00);

INSERT INTO public.settlements (id, group_id, from_user, to_user, amount, created_by, status)
VALUES ((SELECT v FROM t_ids WHERE k='s1'), (SELECT v FROM t_ids WHERE k='g1'),
        (SELECT v FROM t_ids WHERE k='u1'), (SELECT v FROM t_ids WHERE k='u2'), 25.00,
        (SELECT v FROM t_ids WHERE k='u1'), 'pending')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.friendships (id, requester_id, receiver_id, status)
VALUES ((SELECT v FROM t_ids WHERE k='f1'), (SELECT v FROM t_ids WHERE k='u1'),
        (SELECT v FROM t_ids WHERE k='u2'), 'pending')
ON CONFLICT (id) DO NOTHING;

-- 3. The object check bites -------------------------------------------------------------------------
DO $$
BEGIN
  BEGIN
    INSERT INTO public.notifications (user_id, type, title, message, params)
    VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'expense', 'shape check', 'shape check', '"not an object"'::jsonb);

    RAISE EXCEPTION '#449: a notification accepted params that are a JSON string, so every reader of params has to defend itself';
  EXCEPTION
    WHEN check_violation THEN
      NULL;  -- expected: the constraint refused it
  END;
END
$$;

-- 4. An expense split carries the facts the sentence is made of ---------------------------------------
DO $$
DECLARE
  v_note       record;
  v_share_text text;
  v_group_cur  text;
BEGIN
  SELECT * INTO v_note
    FROM public.notifications
   WHERE user_id = (SELECT v FROM t_ids WHERE k='u2') AND type = 'expense';

  IF NOT FOUND THEN
    RAISE EXCEPTION '#449: adding a split wrote no expense notification for the member who owes';
  END IF;

  IF v_note.params = '{}'::jsonb THEN
    RAISE EXCEPTION '#449: the expense notification was written with empty params, so nothing can translate it';
  END IF;

  IF v_note.params->>'event' IS DISTINCT FROM 'expense_added' THEN
    RAISE EXCEPTION '#449: expense params.event is %, not expense_added', v_note.params->>'event';
  END IF;

  SELECT s.amount::text INTO v_share_text
    FROM public.expense_splits s
   WHERE s.expense_id = (SELECT v FROM t_ids WHERE k='e1')
     AND s.user_id = (SELECT v FROM t_ids WHERE k='u2');

  IF v_note.params->>'amount' IS DISTINCT FROM v_share_text THEN
    RAISE EXCEPTION '#449: params.amount is %, but the split this notification is about is % - the parameter is not the share the sentence talks about',
      v_note.params->>'amount', v_share_text;
  END IF;

  IF position(v_note.params->>'amount' IN v_note.message) = 0 THEN
    RAISE EXCEPTION '#449: the stored message and params disagree about the amount: message reads %, params says %',
      v_note.message, v_note.params->>'amount';
  END IF;

  -- `->>` renders a JSON number and a JSON string identically, so the text check above cannot see
  -- the difference. This is the one that can: a jsonb number arrives in JavaScript as a float.
  IF jsonb_typeof(v_note.params->'amount') <> 'string' THEN
    RAISE EXCEPTION '#449: params.amount is stored as %, not text, so the client receives a float',
      jsonb_typeof(v_note.params->'amount');
  END IF;

  SELECT g.currency INTO v_group_cur FROM public.groups g WHERE g.id = (SELECT v FROM t_ids WHERE k='g1');

  IF v_note.params->>'currency' IS DISTINCT FROM v_group_cur THEN
    RAISE EXCEPTION '#449: params.currency is %, but the group''s currency is %', v_note.params->>'currency', v_group_cur;
  END IF;

  IF v_note.params->>'expense_name' IS DISTINCT FROM 'Dinner' THEN
    RAISE EXCEPTION '#449: params.expense_name is %, not the expense''s name', v_note.params->>'expense_name';
  END IF;

  IF v_note.params->>'payer_name' IS DISTINCT FROM 'Param U1' THEN
    RAISE EXCEPTION '#449: params.payer_name is %, not the payer''s display name', v_note.params->>'payer_name';
  END IF;

  IF v_note.params->>'group_id' IS DISTINCT FROM (SELECT v::text FROM t_ids WHERE k='g1') THEN
    RAISE EXCEPTION '#449: params.group_id is %, not the group the expense is in', v_note.params->>'group_id';
  END IF;

  -- The copy itself did not move: the sentence is the one the row has always carried.
  IF v_note.message NOT LIKE 'Param U1 added "Dinner" — you owe %' THEN
    RAISE EXCEPTION '#449: the stored expense sentence changed shape: %', v_note.message;
  END IF;
END
$$;

-- 5. A settlement carries the sender, the amount, the currency and the group name ---------------------
DO $$
DECLARE
  v_note       record;
  v_amt_text   text;
  v_group_name text;
BEGIN
  SELECT * INTO v_note
    FROM public.notifications
   WHERE user_id = (SELECT v FROM t_ids WHERE k='u2') AND type = 'settlement';

  IF NOT FOUND THEN
    RAISE EXCEPTION '#449: a pending settlement wrote no notification for the person being paid';
  END IF;

  IF v_note.params->>'event' IS DISTINCT FROM 'settlement_requested' THEN
    RAISE EXCEPTION '#449: settlement params.event is %, not settlement_requested', v_note.params->>'event';
  END IF;

  SELECT s.amount::text INTO v_amt_text FROM public.settlements s WHERE s.id = (SELECT v FROM t_ids WHERE k='s1');
  IF v_note.params->>'amount' IS DISTINCT FROM v_amt_text THEN
    RAISE EXCEPTION '#449: settlement params.amount is %, but the settlement is %', v_note.params->>'amount', v_amt_text;
  END IF;

  IF position(v_note.params->>'amount' IN v_note.message) = 0 THEN
    RAISE EXCEPTION '#449: the settlement message and its params disagree about the amount: % vs %',
      v_note.message, v_note.params->>'amount';
  END IF;

  IF jsonb_typeof(v_note.params->'amount') <> 'string' THEN
    RAISE EXCEPTION '#449: settlement params.amount is stored as %, not text, so the client receives a float',
      jsonb_typeof(v_note.params->'amount');
  END IF;

  SELECT g.name INTO v_group_name FROM public.groups g WHERE g.id = (SELECT v FROM t_ids WHERE k='g1');
  IF v_note.params->>'group_name' IS DISTINCT FROM v_group_name THEN
    RAISE EXCEPTION '#449: settlement params.group_name is %, not the group''s name %', v_note.params->>'group_name', v_group_name;
  END IF;

  IF v_note.params->>'sender_name' IS DISTINCT FROM 'Param U1' THEN
    RAISE EXCEPTION '#449: settlement params.sender_name is %, not the sender''s display name', v_note.params->>'sender_name';
  END IF;
END
$$;

-- 6. A new member carries the group's real name -------------------------------------------------------
DO $$
DECLARE
  v_note record;
BEGIN
  INSERT INTO public.group_members (group_id, user_id, role)
  VALUES ((SELECT v FROM t_ids WHERE k='g1'), (SELECT v FROM t_ids WHERE k='u3'), 'member')
  ON CONFLICT DO NOTHING;

  SELECT * INTO v_note
    FROM public.notifications
   WHERE user_id = (SELECT v FROM t_ids WHERE k='u3') AND type = 'group';

  IF NOT FOUND THEN
    RAISE EXCEPTION '#449: being added to a group wrote no notification';
  END IF;

  IF v_note.params->>'event' IS DISTINCT FROM 'member_added' THEN
    RAISE EXCEPTION '#449: group params.event is %, not member_added', v_note.params->>'event';
  END IF;

  IF v_note.params->>'group_name' IS DISTINCT FROM 'Params group' THEN
    RAISE EXCEPTION '#449: params.group_name is %, not the group''s real name', v_note.params->>'group_name';
  END IF;

  IF v_note.params->>'group_id' IS DISTINCT FROM (SELECT v::text FROM t_ids WHERE k='g1') THEN
    RAISE EXCEPTION '#449: params.group_id is %, not the group that was joined', v_note.params->>'group_id';
  END IF;
END
$$;

-- 7. The two friend-request sentences are distinguishable ---------------------------------------------
DO $$
DECLARE
  v_sent     record;
  v_accepted record;
BEGIN
  SELECT * INTO v_sent
    FROM public.notifications
   WHERE user_id = (SELECT v FROM t_ids WHERE k='u2') AND type = 'friend_request';

  IF NOT FOUND THEN
    RAISE EXCEPTION '#449: a friend request wrote no notification for the receiver';
  END IF;

  IF v_sent.params->>'event' IS DISTINCT FROM 'friend_request_sent' THEN
    RAISE EXCEPTION '#449: the sent request is marked %, so the client cannot tell the two friend sentences apart', v_sent.params->>'event';
  END IF;

  UPDATE public.friendships SET status = 'accepted' WHERE id = (SELECT v FROM t_ids WHERE k='f1');

  SELECT * INTO v_accepted
    FROM public.notifications
   WHERE user_id = (SELECT v FROM t_ids WHERE k='u1') AND type = 'friend_request';

  IF NOT FOUND THEN
    RAISE EXCEPTION '#449: accepting a friend request wrote no notification for the requester';
  END IF;

  IF v_accepted.params->>'event' IS DISTINCT FROM 'friend_request_accepted' THEN
    RAISE EXCEPTION '#449: the accepted request is marked %, which is the same variant the sent one uses', v_accepted.params->>'event';
  END IF;

  IF v_sent.params->>'event' = v_accepted.params->>'event' THEN
    RAISE EXCEPTION '#449: both friend-request sentences share one type and one event, so nothing can choose between them';
  END IF;
END
$$;

-- 8. A row written without params stays a legacy row --------------------------------------------------
DO $$
DECLARE
  v_note record;
  v_legacy integer;
BEGIN
  INSERT INTO public.notifications (user_id, type, title, message)
  VALUES ((SELECT v FROM t_ids WHERE k='u3'), 'expense', 'Legacy title', 'Legacy sentence that predates the cutover.')
  RETURNING * INTO v_note;

  IF v_note.params IS DISTINCT FROM '{}'::jsonb THEN
    RAISE EXCEPTION '#449: a row inserted without params carries %, so the client cannot tell it is a legacy row', v_note.params;
  END IF;

  IF v_note.message <> 'Legacy sentence that predates the cutover.' THEN
    RAISE EXCEPTION '#449: the stored message of a legacy row was changed by the migration: %', v_note.message;
  END IF;

  IF jsonb_typeof(v_note.params) <> 'object' THEN
    RAISE EXCEPTION '#449: a legacy row''s params is not an object';
  END IF;

  SELECT count(*) INTO v_legacy
    FROM public.notifications
   WHERE user_id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3'))
     AND params = '{}'::jsonb;

  IF v_legacy <> 1 THEN
    RAISE EXCEPTION '#449: % rows written by this test carry empty params, but only the one inserted without params should', v_legacy;
  END IF;
END
$$;

ROLLBACK;
