-- [DB] #175: `decline_friend_request(uuid)` is gone, and the path it duplicated still works.
--
-- Two things are asserted, and the second is the one that matters: the RPC is absent from the
-- catalogue, and a receiver can still decline a pending request through the table, which is what the
-- app actually does. A drop that removed the dead function and also removed the only working decline
-- would pass a catalogue-only test.
--
-- The narrow rule is asserted too, because it is the reason the RPC was the wrong implementation: the
-- client deletes by id AND receiver AND status = 'pending', so an accepted friendship is not
-- declinable through that path, while the dropped function's WHERE clause had no status filter.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/decline_friend_request.sql

\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

CREATE FUNCTION pg_temp.as_user(uid uuid, stmt text) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  n integer;
  v_prev_role text := current_setting('role');
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  BEGIN
    EXECUTE stmt;
    GET DIAGNOSTICS n = ROW_COUNT;
  EXCEPTION WHEN insufficient_privilege OR check_violation THEN
    n := -1;
  END;
  PERFORM set_config('role', v_prev_role, true);
  RETURN n;
END $$;

GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION pg_temp.as_user(uuid, text) TO authenticated;

-- 1. The function is gone --------------------------------------------------------------------------
DO $$
BEGIN
  PERFORM pg_temp.check(
    to_regprocedure('public.decline_friend_request(uuid)') IS NULL,
    'decline_friend_request(uuid) is absent from the catalogue');

  PERFORM pg_temp.check(
    NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                WHERE n.nspname = 'public' AND p.proname = 'decline_friend_request'),
    'no function of that name survives under any signature');
END $$;

-- 2. The path the app uses still declines a pending request ----------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', 'b1111111-1111-1111-1111-111111111111'),
  ('u2', 'b2222222-2222-2222-2222-222222222222'),
  ('u3', 'b5555555-5555-5555-5555-555555555555'),
  ('p1', 'b3333333-3333-3333-3333-333333333333'),
  ('a1', 'b4444444-4444-4444-4444-444444444444');

DELETE FROM public.friendships WHERE id IN (SELECT v FROM t_ids WHERE k IN ('p1','a1'));
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3'));
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids WHERE k IN ('u1','u2','u3'));

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'decline1@example.test', '{"username":"decline_one"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'decline2@example.test', '{"username":"decline_two"}'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'decline3@example.test', '{"username":"decline_three"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'decline_one', 'Decline One'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'decline_two', 'Decline Two'),
       ((SELECT v FROM t_ids WHERE k='u3'), 'decline_three', 'Decline Three')
ON CONFLICT (id) DO NOTHING;

-- A pending request u1 -> u2, and an accepted friendship u3 -> u2. `friendships_unique_pair` is
-- (requester_id, receiver_id), so the accepted row needs its own pair.
INSERT INTO public.friendships (id, requester_id, receiver_id, status)
VALUES ((SELECT v FROM t_ids WHERE k='p1'), (SELECT v FROM t_ids WHERE k='u1'),
        (SELECT v FROM t_ids WHERE k='u2'), 'pending'),
       ((SELECT v FROM t_ids WHERE k='a1'), (SELECT v FROM t_ids WHERE k='u3'),
        (SELECT v FROM t_ids WHERE k='u2'), 'accepted');

DO $$
DECLARE
  u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  u3 uuid := (SELECT v FROM t_ids WHERE k='u3');
  p1 uuid := (SELECT v FROM t_ids WHERE k='p1');
  a1 uuid := (SELECT v FROM t_ids WHERE k='a1');
  n integer;
BEGIN
  -- hooks/use-friends.ts and the notifications page both send exactly this shape.
  PERFORM pg_temp.check(
    pg_temp.as_user(u2, format(
      $q$DELETE FROM public.friendships
         WHERE id = %L AND receiver_id = %L AND status = 'pending'$q$, p1, u2)) = 1,
    'the receiver still declines a pending request through the table');

  PERFORM pg_temp.check(
    pg_temp.as_user(u2, format(
      $q$DELETE FROM public.friendships
         WHERE id = %L AND receiver_id = %L AND status = 'pending'$q$, a1, u2)) = 0,
    'the same path cannot decline an accepted friendship');

  -- And the accepted friendship is still there, which is what the dropped RPC would have deleted.
  SELECT count(*) INTO n FROM public.friendships WHERE id = a1;
  PERFORM pg_temp.check(n = 1, 'the accepted friendship survived the decline attempt');

  -- The requester cannot cancel through the receiver's filter: the client path is the receiver's.
  PERFORM pg_temp.check(
    pg_temp.as_user(u3, format(
      $q$DELETE FROM public.friendships
         WHERE id = %L AND receiver_id = %L AND status = 'pending'$q$, a1, u2)) = 0,
    'the requester cannot delete through the receiver-only filter');
END $$;

ROLLBACK;
