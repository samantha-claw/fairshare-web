-- [DB] Behavioural tests for `public.push_subscriptions` (#19).
--
-- The table exists so the settings page's upsert and delete can run at all; the point of this file is
-- that it is safe as well as present. Every assertion runs as a real role with a real JWT claim, and
-- the write the app performs must succeed while the write the policy exists to stop must be refused.
-- The whole file runs inside one transaction and rolls back, so it leaves nothing behind.
--
--   psql "postgresql://postgres:postgres@localhost:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/tests/push_subscriptions.sql
--
-- CI runs this in the Migrations job against the database it has just migrated.

\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.check(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  -- IS NOT TRUE, not NOT ok: a NULL result means the assertion could not be evaluated, and NOT NULL
  -- is NULL, so the check would report a pass.
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED: %', label;
  END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

-- Runs a statement as the given user and returns the rows it affected. -1 means it was refused
-- outright, which is how INSERT and a CHECK or RLS WITH CHECK violation surface; 0 means it ran and
-- no row was reachable, which is how RLS refuses UPDATE and DELETE.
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
  EXCEPTION WHEN insufficient_privilege OR check_violation OR unique_violation THEN
    n := -1;
  END;
  PERFORM set_config('role', v_prev_role, true);
  RETURN n;
END $$;

GRANT EXECUTE ON FUNCTION pg_temp.check(boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION pg_temp.as_user(uuid, text) TO authenticated;

-- Fixtures ----------------------------------------------------------------------------------------
CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);
INSERT INTO t_ids VALUES
  ('u1', 'a1111111-1111-1111-1111-111111111111'),
  ('u2', 'a2222222-2222-2222-2222-222222222222');

DELETE FROM public.push_subscriptions WHERE user_id IN (SELECT v FROM t_ids);
DELETE FROM public.profiles WHERE id IN (SELECT v FROM t_ids);
DELETE FROM auth.users WHERE id IN (SELECT v FROM t_ids);

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'push1@example.test', '{"username":"push_one"}'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'push2@example.test', '{"username":"push_two"}')
ON CONFLICT (id) DO NOTHING;

-- on_auth_user_created (#96) already created these rows; the conflict branch is a no-op kept so the
-- file does not depend on the trigger having run.
INSERT INTO public.profiles (id, username, display_name)
VALUES ((SELECT v FROM t_ids WHERE k='u1'), 'push_one', 'Push One'),
       ((SELECT v FROM t_ids WHERE k='u2'), 'push_two', 'Push Two')
ON CONFLICT (id) DO NOTHING;

-- 1. The shape the client depends on ---------------------------------------------------------------
DO $$
DECLARE
  u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  n integer;
BEGIN
  PERFORM pg_temp.check(
    (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.push_subscriptions'::regclass),
    'push_subscriptions has row level security enabled');

  -- The client upserts with `onConflict: "user_id,endpoint"`. Without this exact constraint PostgREST
  -- cannot resolve the conflict target and the upsert raises instead of updating.
  PERFORM pg_temp.check(
    EXISTS (SELECT 1 FROM pg_constraint
            WHERE conrelid = 'public.push_subscriptions'::regclass
              AND contype = 'u'
              AND conname = 'push_subscriptions_user_endpoint_key'),
    'unique (user_id, endpoint) exists for the client upsert');

  PERFORM pg_temp.check(
    EXISTS (SELECT 1 FROM pg_constraint
            WHERE conrelid = 'public.push_subscriptions'::regclass
              AND contype = 'f' AND confdeltype = 'c'
              AND confrelid = 'public.profiles'::regclass),
    'the foreign key cascades from profiles');

  PERFORM pg_temp.check(
    (SELECT count(*) FROM pg_policies
     WHERE schemaname = 'public' AND tablename = 'push_subscriptions') = 4,
    'four policies, one per verb');

  PERFORM pg_temp.check(
    NOT has_table_privilege('anon', 'public.push_subscriptions', 'SELECT')
    AND NOT has_table_privilege('anon', 'public.push_subscriptions', 'INSERT')
    AND NOT has_table_privilege('anon', 'public.push_subscriptions', 'UPDATE')
    AND NOT has_table_privilege('anon', 'public.push_subscriptions', 'DELETE'),
    'anon holds no privilege on push_subscriptions');

  PERFORM pg_temp.check(
    has_table_privilege('authenticated', 'public.push_subscriptions', 'SELECT')
    AND has_table_privilege('authenticated', 'public.push_subscriptions', 'INSERT')
    AND has_table_privilege('authenticated', 'public.push_subscriptions', 'UPDATE')
    AND has_table_privilege('authenticated', 'public.push_subscriptions', 'DELETE'),
    'authenticated holds the four verbs the settings page uses');

  -- 2. The write the app performs ----------------------------------------------------------------
  PERFORM pg_temp.check(
    pg_temp.as_user(u1, format(
      $q$INSERT INTO public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
         VALUES (%L, 'https://push.example.test/send/aaa', 'p256dh_key', 'auth_key', 'test-agent')$q$, u1)) = 1,
    'a user can insert their own subscription');

  -- The upsert, exactly as notification-settings.tsx sends it.
  PERFORM pg_temp.check(
    pg_temp.as_user(u1, format(
      $q$INSERT INTO public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, updated_at)
         VALUES (%L, 'https://push.example.test/send/aaa', 'p256dh_key', 'auth_key', 'test-agent', now())
         ON CONFLICT (user_id, endpoint)
         DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth,
                       user_agent = EXCLUDED.user_agent, updated_at = EXCLUDED.updated_at$q$, u1)) = 1,
    'the client upsert updates the existing row instead of raising');

  SELECT count(*) INTO n FROM public.push_subscriptions WHERE user_id = u1;
  PERFORM pg_temp.check(n = 1, 'the upsert left one row, not two');

  -- 3. The writes the policies exist to stop ------------------------------------------------------
  PERFORM pg_temp.check(
    pg_temp.as_user(u2, format(
      $q$INSERT INTO public.push_subscriptions (user_id, endpoint, p256dh, auth)
         VALUES (%L, 'https://push.example.test/send/bbb', 'p256dh_key', 'auth_key')$q$, u1)) = -1,
    'a user cannot insert a subscription for someone else');

  PERFORM pg_temp.check(
    pg_temp.as_user(u2, $q$UPDATE public.push_subscriptions SET endpoint = 'https://evil.example.test/x'$q$) = 0,
    'a user cannot update another user''s subscription');

  PERFORM pg_temp.check(
    pg_temp.as_user(u2, $q$DELETE FROM public.push_subscriptions$q$) = 0,
    'a user cannot delete another user''s subscription');

  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u2, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.push_subscriptions;
  PERFORM pg_temp.check(n = 0, 'another user''s subscription is not readable');
  PERFORM set_config('role', 'none', true);
  PERFORM set_config('request.jwt.claims', '', true);

  -- The bounds bite: a client cannot store an unbounded string, and an empty endpoint is refused.
  PERFORM pg_temp.check(
    pg_temp.as_user(u1, format(
      $q$INSERT INTO public.push_subscriptions (user_id, endpoint, p256dh, auth)
         VALUES (%L, 'short', 'p256dh_key', 'auth_key')$q$, u1)) = -1,
    'an endpoint below the length floor is refused');

  PERFORM pg_temp.check(
    pg_temp.as_user(u1, format(
      $q$INSERT INTO public.push_subscriptions (user_id, endpoint, p256dh, auth)
         VALUES (%L, repeat('x', 2049), 'p256dh_key', 'auth_key')$q$, u1)) = -1,
    'an endpoint above the length cap is refused');

  -- 4. The owner's own delete, and the cascade ----------------------------------------------------
  PERFORM pg_temp.check(
    pg_temp.as_user(u1, $q$DELETE FROM public.push_subscriptions$q$) = 1,
    'a user can delete their own subscription');

  INSERT INTO public.push_subscriptions (user_id, endpoint, p256dh, auth)
  VALUES (u1, 'https://push.example.test/send/ccc', 'p256dh_key', 'auth_key');

  DELETE FROM public.profiles WHERE id = u1;
  SELECT count(*) INTO n FROM public.push_subscriptions WHERE user_id = u1;
  PERFORM pg_temp.check(n = 0, 'deleting the profile removes its subscriptions');

  -- Put the profile back so the table-level block below has a valid owner to insert against.
  INSERT INTO public.profiles (id, username, display_name)
  VALUES (u1, 'push_one', 'Push One');
END $$;

-- 5. Uniqueness at the table level, independent of RLS ---------------------------------------------
DO $$
DECLARE
  u1 uuid := (SELECT v FROM t_ids WHERE k='u1');
  u2 uuid := (SELECT v FROM t_ids WHERE k='u2');
  v_refused boolean := false;
BEGIN
  INSERT INTO public.push_subscriptions (user_id, endpoint, p256dh, auth)
  VALUES (u2, 'https://push.example.test/send/ddd', 'p256dh_key', 'auth_key');

  BEGIN
    INSERT INTO public.push_subscriptions (user_id, endpoint, p256dh, auth)
    VALUES (u2, 'https://push.example.test/send/ddd', 'other_key', 'other_auth');
  EXCEPTION WHEN unique_violation THEN
    v_refused := true;
  END;

  PERFORM pg_temp.check(v_refused, 'the same user cannot hold the same endpoint twice');

  -- Two different users may share an endpoint only in the sense the constraint allows: the pair is
  -- what is unique, so this insert is expected to succeed and is asserted so a later change to a
  -- global UNIQUE(endpoint) is caught.
  -- Asserted, not narrated: the insert above must actually leave a second row, because a global
  -- UNIQUE(endpoint) would have refused it and this file would otherwise report nothing.
  INSERT INTO public.push_subscriptions (user_id, endpoint, p256dh, auth)
  VALUES (u1, 'https://push.example.test/send/ddd', 'p256dh_key', 'auth_key');
  PERFORM pg_temp.check(
    (SELECT count(*) FROM public.push_subscriptions WHERE endpoint = 'https://push.example.test/send/ddd') = 2,
    'uniqueness is per (user_id, endpoint): two users can hold the same endpoint');
END $$;

ROLLBACK;
