-- [DB] #19: `push_subscriptions`, the table the notification settings have always written to.
--
-- WHAT WAS WRONG. `components/notification-settings.tsx` upserts into `public.push_subscriptions`
-- and deletes from it, and the table has never existed in any environment: the audit on #19 found 10
-- tables in `public` and this was not one of them. So enabling push notifications on the settings
-- page fails, and it fails as a PostgREST "relation does not exist" that the component reports as a
-- generic enable error, which is why it looked like a permission problem rather than a missing table.
--
-- THE OTHER HALF OF #19 WAS NOT A TABLE. The three `avatars` references in `hooks/use-profile-edit.ts`
-- are all `supabase.storage.from("avatars")` - upload, public URL and remove - so there is no table to
-- create. Checked on Dev: the bucket exists and is `public = true`, `storage.objects` has no policies,
-- and no migration creates the bucket, so a fresh stack has nothing. That half cannot be a migration
-- from this lane: `storage.objects` is owned by `supabase_storage_admin` and the migration role is not
-- a member of it on Dev, so a `CREATE POLICY` there fails the apply. It is recorded on #19 as an ops
-- step with the exact policy SQL rather than smuggled into a migration that would break the apply.
--
-- THE SHAPE COMES FROM THE CALL SITE, not from what a push table usually looks like. The upsert sends
-- exactly `user_id, endpoint, p256dh, auth, user_agent, updated_at` and passes
-- `onConflict: "user_id,endpoint"`, so the uniqueness that makes that upsert work has to be a real
-- constraint on those two columns. The delete filters on `endpoint` alone and relies on RLS to keep it
-- to the caller's own rows, which is why the policy is what pins ownership, not the query.
--
-- ON DELETE CASCADE FROM `profiles`, like every other user-owned table here: `delete_my_account()`
-- deletes the auth user, which cascades to the profile, and a subscription outliving its profile would
-- be an endpoint nobody can remove.

CREATE TABLE public.push_subscriptions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  endpoint    text NOT NULL,
  p256dh      text NOT NULL,
  auth        text NOT NULL,
  user_agent  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),

  -- The constraint the client's `onConflict: "user_id,endpoint"` upsert depends on. Without it the
  -- upsert raises instead of updating, and re-enabling notifications on the same browser fails.
  CONSTRAINT push_subscriptions_user_endpoint_key UNIQUE (user_id, endpoint),

  -- Bounds, not validation: a push endpoint is a URL the browser's push service issued, and the two
  -- keys are base64url blobs. These caps stop a client writing an unbounded string into a column the
  -- settings page reads back; they do not try to prove the values are a working subscription.
  CONSTRAINT push_subscriptions_endpoint_len CHECK (char_length(endpoint) BETWEEN 8 AND 2048),
  CONSTRAINT push_subscriptions_p256dh_len   CHECK (char_length(p256dh) BETWEEN 1 AND 512),
  CONSTRAINT push_subscriptions_auth_len     CHECK (char_length(auth) BETWEEN 1 AND 512),
  CONSTRAINT push_subscriptions_agent_len    CHECK (user_agent IS NULL OR char_length(user_agent) <= 1024)
);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

-- One row belongs to exactly one user, and every policy is that sentence. There is no read path for
-- another user's subscription anywhere in the app, and a push endpoint is a capability: whoever holds
-- it can send notifications to that browser, so nothing but the owner may see or touch the row.

CREATE POLICY push_subscriptions_select_own ON public.push_subscriptions
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY push_subscriptions_insert_own ON public.push_subscriptions
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

-- The upsert's UPDATE half needs both halves of the policy: USING decides which row it may touch,
-- WITH CHECK decides what it may leave behind. A WITH CHECK that only said `user_id = auth.uid()`
-- would still allow rewriting the row onto another user_id if the insert half were ever loosened.
CREATE POLICY push_subscriptions_update_own ON public.push_subscriptions
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY push_subscriptions_delete_own ON public.push_subscriptions
  FOR DELETE TO authenticated
  USING (user_id = auth.uid());

-- Grants, per the #14 matrix: `authenticated` gets exactly the four verbs the settings page uses, and
-- `anon` gets nothing. A signed-out caller has no subscription to manage and no session to tie one to.
-- The default ACLs on a fresh stack hand every new table ALL to anon and authenticated (#14), so both
-- the REVOKE and the explicit GRANT are load-bearing: without the REVOKE, `anon` keeps INSERT.
REVOKE ALL ON public.push_subscriptions FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.push_subscriptions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.push_subscriptions TO service_role;

-- Guard: the state this migration exists to create, asserted here so a later migration that drops a
-- policy, a grant or the constraint fails the apply instead of the settings page.
DO $$
DECLARE
  v_missing text[] := ARRAY[]::text[];
BEGIN
  IF to_regclass('public.push_subscriptions') IS NULL THEN
    v_missing := array_append(v_missing, 'table missing');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'push_subscriptions' AND c.relrowsecurity
  ) THEN
    v_missing := array_append(v_missing, 'RLS not enabled');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.push_subscriptions'::regclass
      AND conname = 'push_subscriptions_user_endpoint_key'
  ) THEN
    v_missing := array_append(v_missing, 'unique (user_id, endpoint) missing');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.push_subscriptions'::regclass
      AND contype = 'f' AND confdeltype = 'c'
  ) THEN
    v_missing := array_append(v_missing, 'no ON DELETE CASCADE foreign key');
  END IF;

  IF (SELECT count(*) FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'push_subscriptions') <> 4 THEN
    v_missing := array_append(v_missing, 'expected 4 policies');
  END IF;

  -- All four verbs, not the two the client uses: a later migration granting `anon` UPDATE or DELETE
  -- would otherwise pass this guard, and a guard that only checks the verbs nobody was going to add is
  -- not a guard.
  IF has_table_privilege('anon', 'public.push_subscriptions', 'SELECT')
     OR has_table_privilege('anon', 'public.push_subscriptions', 'INSERT')
     OR has_table_privilege('anon', 'public.push_subscriptions', 'UPDATE')
     OR has_table_privilege('anon', 'public.push_subscriptions', 'DELETE') THEN
    v_missing := array_append(v_missing, 'anon holds a table privilege');
  END IF;

  IF NOT (has_table_privilege('authenticated', 'public.push_subscriptions', 'SELECT')
      AND has_table_privilege('authenticated', 'public.push_subscriptions', 'INSERT')
      AND has_table_privilege('authenticated', 'public.push_subscriptions', 'UPDATE')
      AND has_table_privilege('authenticated', 'public.push_subscriptions', 'DELETE')) THEN
    v_missing := array_append(v_missing, 'authenticated is missing a verb');
  END IF;

  IF array_length(v_missing, 1) IS NOT NULL THEN
    RAISE EXCEPTION 'push_subscriptions is not in the state #19 requires: %', array_to_string(v_missing, ', ');
  END IF;
END $$;
