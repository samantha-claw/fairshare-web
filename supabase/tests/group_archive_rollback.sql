-- [DB] Verification for #477's rollback: after it runs, the writers still answer.
--
-- WHY THIS FILE EXISTS, IN ONE SENTENCE. The first version of the rollback dropped
-- `assert_group_active` and left fourteen writers calling it; plpgsql resolves that at execution, so the
-- rollback applied clean and the schema was broken the moment anyone used it - 42883 on every money
-- writer, which is worse than having no rollback. A test that only checks the objects exist would not
-- have caught it, and neither did the first review. This one calls the writers.
--
-- It runs the rollback INSIDE this file's transaction and then rolls back at the end, so the migration
-- stays applied for every other file in the suite. DDL is transactional in PostgreSQL, which is what
-- makes that possible.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/group_archive_rollback.sql

\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE r_ids (k text PRIMARY KEY, v uuid);
INSERT INTO r_ids VALUES
  ('u1', 'dd111111-1111-4111-8111-111111111111'),
  ('u2', 'dd222222-2222-4222-8222-222222222222'),
  ('u3', 'dd333333-3333-4333-8333-333333333333'),
  ('g1', 'dd444444-4444-4444-8444-444444444444');

DELETE FROM public.notifications  WHERE user_id IN (SELECT v FROM r_ids WHERE k IN ('u1','u2','u3'));
DELETE FROM public.activity_log   WHERE group_id = (SELECT v FROM r_ids WHERE k='g1');
DELETE FROM public.settlements    WHERE group_id = (SELECT v FROM r_ids WHERE k='g1');
DELETE FROM public.expense_splits WHERE expense_id IN (SELECT e.id FROM public.expenses e WHERE e.group_id = (SELECT v FROM r_ids WHERE k='g1'))
   OR expense_id = 'dd555555-5555-4555-8555-555555555555';
DELETE FROM public.expenses       WHERE group_id = (SELECT v FROM r_ids WHERE k='g1');
DELETE FROM public.group_invites  WHERE group_id = (SELECT v FROM r_ids WHERE k='g1');
DELETE FROM public.group_members  WHERE group_id = (SELECT v FROM r_ids WHERE k='g1');
DELETE FROM public.groups         WHERE id = (SELECT v FROM r_ids WHERE k='g1');
DELETE FROM public.friendships    WHERE requester_id IN (SELECT v FROM r_ids WHERE k IN ('u1','u2','u3'))
                                     OR receiver_id IN (SELECT v FROM r_ids WHERE k IN ('u1','u2','u3'));
DELETE FROM public.profiles       WHERE id IN (SELECT v FROM r_ids WHERE k IN ('u1','u2','u3'));
DELETE FROM auth.users            WHERE id IN (SELECT v FROM r_ids WHERE k IN ('u1','u2','u3'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM r_ids WHERE k='u1'), 'rb_u1@example.test', '{"username":"rb_u1"}'),
       ((SELECT v FROM r_ids WHERE k='u2'), 'rb_u2@example.test', '{"username":"rb_u2"}'),
       ((SELECT v FROM r_ids WHERE k='u3'), 'rb_u3@example.test', '{"username":"rb_u3"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM r_ids WHERE k='u1'), 'rb_u1', 'Rollback U1'),
       ((SELECT v FROM r_ids WHERE k='u2'), 'rb_u2', 'Rollback U2'),
       ((SELECT v FROM r_ids WHERE k='u3'), 'rb_u3', 'Rollback U3')
ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name;

INSERT INTO public.groups (id, name, owner_id, currency)
VALUES ((SELECT v FROM r_ids WHERE k='g1'), 'Rollback group', (SELECT v FROM r_ids WHERE k='u1'), 'EGP')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.group_members (group_id, user_id, role)
VALUES ((SELECT v FROM r_ids WHERE k='g1'), (SELECT v FROM r_ids WHERE k='u1'), 'owner'),
       ((SELECT v FROM r_ids WHERE k='g1'), (SELECT v FROM r_ids WHERE k='u2'), 'member')
ON CONFLICT DO NOTHING;

-- A debt in the direction the settlement check needs: u2 pays 20.00 and u1's share is 15.00, so u1 owes
-- u2 5.00 and a settlement from u1 is a valid one. Without this the settlement writer answers 22023
-- (nothing owed) and the test would read as a rollback failure rather than a fixture mistake.
INSERT INTO public.expenses (id, group_id, name, amount, currency, paid_by, split_type, created_by, expense_date)
VALUES ('dd555555-5555-4555-8555-555555555555', (SELECT v FROM r_ids WHERE k='g1'), 'Seeded debt', 20.00, 'EGP',
        (SELECT v FROM r_ids WHERE k='u2'), 'exact', (SELECT v FROM r_ids WHERE k='u2'), current_date);
INSERT INTO public.expense_splits (expense_id, user_id, amount)
VALUES ('dd555555-5555-4555-8555-555555555555', (SELECT v FROM r_ids WHERE k='u1'), 15.00),
       ('dd555555-5555-4555-8555-555555555555', (SELECT v FROM r_ids WHERE k='u2'), 5.00);

CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION '#477 rollback verification failed: %', label;
  END IF;
END $$;

CREATE FUNCTION pg_temp.as_user(p_uid uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_prev   text := current_setting('role');
  v_rows   integer;
  v_detail text;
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
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
    PERFORM set_config('role', v_prev, true);
    RETURN SQLSTATE || '|' || coalesce(v_detail, '') || '|';
  END;
END $$;

-- The rollback, run for real, inside this transaction.
\ir ../rollback/20261226020000_group_archive.rollback.sql

DO $$
DECLARE
  v_u1 uuid := (SELECT v FROM r_ids WHERE k='u1');
  v_u2 uuid := (SELECT v FROM r_ids WHERE k='u2');
  v_g1 uuid := (SELECT v FROM r_ids WHERE k='g1');
  v_r  text;
BEGIN
  -- The objects the migration added are gone...
  PERFORM pg_temp.check(NOT EXISTS (SELECT 1 FROM information_schema.columns
                                    WHERE table_schema='public' AND table_name='groups' AND column_name='archived_at'),
    'the archived_at column is gone');
  PERFORM pg_temp.check(NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                                    WHERE n.nspname='public' AND p.proname='assert_group_active'),
    'assert_group_active is gone, which is exactly why the writers below matter');

  -- ...and the writers still answer. One of each kind, because the failure mode was a whole class.
  v_r := pg_temp.as_user(v_u1, format(
    'SELECT public.add_expense_custom_split(%L, %L, %s, %L::jsonb, %L, %L, %L)::text',
    v_g1, 'After rollback', 10.00,
    json_build_array(json_build_object('user_id', v_u1, 'amount', 10.00))::text, 'exact', v_u1, 'other'));
  PERFORM pg_temp.check(v_r LIKE 'ok:%',
    'an EXPENSE writer works after the rollback, not 42883 (' || v_r || ')');

  v_r := pg_temp.as_user(v_u1, format('SELECT public.create_settlement(%L, %L, %s)::text', v_g1, v_u2, 1.00));
  PERFORM pg_temp.check(v_r LIKE 'ok:%',
    'a SETTLEMENT writer works after the rollback (' || v_r || ')');

  v_r := pg_temp.as_user(v_u1, format('SELECT public.reset_group_invite_token(%L)::text', v_g1));
  PERFORM pg_temp.check(v_r LIKE 'ok:%',
    'an INVITE writer works after the rollback (' || v_r || ')');

  v_r := pg_temp.as_user(v_u1, format('SELECT public.update_group_description(%L, %L)::text', v_g1, 'after rollback'));
  PERFORM pg_temp.check(v_r LIKE 'ok:%',
    'a METADATA writer works after the rollback (' || v_r || ')');

  -- And no writer answers with the error this file exists to prevent.
  PERFORM pg_temp.check(v_r NOT LIKE '42883%', 'no writer returned 42883');
END
$$;

ROLLBACK;
