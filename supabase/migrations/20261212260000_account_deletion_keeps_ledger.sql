-- [DB] #124: deleting an account anonymises it and keeps the ledger, instead of cascading it away.
--
-- WHAT WAS WRONG. `delete_my_account()` anonymised the profile, deleted the memberships, friendships
-- and notifications, and then deleted the auth user. Everything money-related cascades from
-- `profiles`, which cascades from `auth.users`, so that last statement removed the expenses the user
-- paid (with the other members' splits inside them), the splits they owed, and every settlement they
-- were party to. Other members' balances changed as a side effect of someone else deleting their
-- account, and an expense could be left whose splits no longer sum to its amount - the residual
-- `group_balances` reports and `simplify_group_debts` refuses.
--
-- #90/PR #123 closed the hole by refusing deletion while the user appears in any expense or settlement
-- in a group with another member. That is correct for the ledger and wrong for the person: anyone who
-- has ever split a dinner can no longer delete their account, at all.
--
-- WHAT THIS DOES. Two halves, and the second is what makes the first safe.
--
--   1. `delete_my_account()` stops deleting the auth user. It anonymises the profile, strips the auth
--      row of everything personal, deletes the provider identities so a sign-in cannot resurrect the
--      account, and leaves the money rows exactly where they are, pointing at the same profile id.
--      The ledger is untouched, so every other member's balance is unchanged and every expense still
--      sums to its amount.
--   2. The five money foreign keys become ON DELETE RESTRICT. Without that, the new function is only
--      correct as long as nobody deletes a profile another way - an admin `DELETE FROM auth.users`, a
--      future cleanup job, or a migration - and each of those would silently take the ledger with it.
--      RESTRICT turns that into a loud foreign-key error. `group_members.user_id` stays CASCADE: a
--      membership row is not money.
--
-- WHAT THIS DOES NOT DECIDE. How a departed member appears on screen. The profile keeps the
-- placeholder text the current function already writes (`[Deleted User]`, `deleted_user_<id8>`), and
-- the new `profiles.deleted_at` column is the fact a UI needs to render its own label or avatar later.
-- No RPC signature changes, so this migration is the ledger fix and nothing else; the display rule is
-- [API]'s and [UI]'s to choose on top of it.
--
-- WHAT IT LEAVES OPEN, deliberately. A signed-in user's access token stays valid until it expires
-- (Supabase's default is an hour), because revoking it means banning the auth row and that is the auth
-- layer's call, not this function's. The app's own delete flow should sign out immediately after this
-- returns; that is an [API] change, recorded in the PR rather than guessed at here.
--
-- NOTHING IS BACKFILLED. A profile deleted under the old function is already gone, with its money rows
-- cascaded away. This migration cannot bring those rows back, and inventing them would be worse than
-- leaving the gap: the groups affected have already been reconciled by hand where they mattered.

-- 1. The fact a UI can render from ---------------------------------------------------------------
-- IF NOT EXISTS so applying this migration twice succeeds, like the rest of the chain. The rollback
-- drops the column, so a rollback-and-re-apply cycle is also clean.
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

COMMENT ON COLUMN public.profiles.deleted_at IS
  '#124: set when the account was deleted. The row is kept so the ledger keeps its owner; NULL means an active account.';

-- 2. The money foreign keys stop cascading --------------------------------------------------------
-- Each of these is a column that answers "whose money is this". Deleting the profile must fail loudly
-- instead of deleting the answer.
ALTER TABLE public.expenses
  DROP CONSTRAINT expenses_paid_by_fkey,
  ADD CONSTRAINT expenses_paid_by_fkey FOREIGN KEY (paid_by) REFERENCES public.profiles(id) ON DELETE RESTRICT;

ALTER TABLE public.expenses
  DROP CONSTRAINT expenses_created_by_fkey,
  ADD CONSTRAINT expenses_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE RESTRICT;

ALTER TABLE public.expense_splits
  DROP CONSTRAINT expense_splits_user_id_fkey,
  ADD CONSTRAINT expense_splits_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;

ALTER TABLE public.settlements
  DROP CONSTRAINT settlements_from_user_fkey,
  ADD CONSTRAINT settlements_from_user_fkey FOREIGN KEY (from_user) REFERENCES public.profiles(id) ON DELETE RESTRICT;

ALTER TABLE public.settlements
  DROP CONSTRAINT settlements_to_user_fkey,
  ADD CONSTRAINT settlements_to_user_fkey FOREIGN KEY (to_user) REFERENCES public.profiles(id) ON DELETE RESTRICT;

ALTER TABLE public.settlements
  DROP CONSTRAINT settlements_created_by_fkey,
  ADD CONSTRAINT settlements_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE RESTRICT;

-- 3. The function --------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.delete_my_account()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_debt_amount numeric;
  v_owns_groups boolean;
  v_open_balances jsonb;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Owning a group is still refused: anonymising the owner would leave the group with nobody who can
  -- administer it. That is a different problem from this issue and it is not solved by keeping rows.
  SELECT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE user_id = v_user_id AND role = 'owner'
  ) INTO v_owns_groups;

  IF v_owns_groups THEN
    RAISE EXCEPTION 'CANNOT_DELETE_OWNS_GROUPS';
  END IF;

  -- A pending settlement the user owes is still refused. It is a live obligation the other party is
  -- waiting on, and an account that can no longer sign in cannot approve or reject it.
  SELECT COALESCE(SUM(amount), 0) INTO v_debt_amount
  FROM public.settlements
  WHERE from_user = v_user_id AND status = 'pending';

  IF v_debt_amount > 0 THEN
    RAISE EXCEPTION 'CANNOT_DELETE_HAS_DEBT';
  END IF;

  -- #124, refined by Mustafa: the wall moves from "any shared history" to "any money still owed".
  -- Refusing on a non-zero balance rather than on the existence of history is a real loosening - a
  -- person who has settled can delete - and a real tightening of the safety property: because every net
  -- is zero at the moment of deletion, nobody is left with a claim on an account that no longer exists.
  --
  -- The balance comes from `group_balances()`, the one definition from RFC #2, not a second
  -- computation: a second one is how `leave_group` and this function would drift apart. Its own guard
  -- admits any membership row, so a group the user has left is still covered - which matters, because a
  -- later edit can recreate a balance for a departed member.
  SELECT jsonb_agg(
           jsonb_build_object(
             'group_id',   x.group_id,
             'group_name', x.group_name,
             'currency',   x.currency,
             'net_balance', x.net_balance
           ) ORDER BY x.group_name, x.currency
         )
    INTO v_open_balances
  FROM (
    SELECT g.id AS group_id, g.name AS group_name, b.currency, b.net_balance
    FROM public.group_members gm
    JOIN public.groups g ON g.id = gm.group_id
    CROSS JOIN LATERAL public.group_balances(g.id) b
    WHERE gm.user_id = v_user_id
      AND b.user_id = v_user_id
      AND b.net_balance <> 0
  ) x;

  IF v_open_balances IS NOT NULL THEN
    -- The payload is the point: the app has to name the groups that need settling, in both languages.
    -- ERRCODE 23514 with the list in DETAIL, so PostgREST surfaces message and detail to the client.
    RAISE EXCEPTION 'CANNOT_DELETE_HAS_OPEN_BALANCES'
      USING ERRCODE = '23514', DETAIL = v_open_balances::text;
  END IF;

  -- Anonymise in place. The row stays so `expenses`, `expense_splits` and `settlements` keep a valid
  -- owner, and so every other member's balance still computes.
  -- NO NAME IS STORED. The account's own name goes to NULL and the label is rendered from
  -- `deleted_at`, because a stored label is a single language and the app needs two: "Deleted User" and
  -- "مستخدم محذوف". Storing one of them would make the other impossible without a migration.
  --
  -- The username cannot be NULL (NOT NULL, and UNIQUE, and visible wherever a member is listed), so it
  -- becomes a placeholder derived from the id: unique by construction, impossible to collide with a
  -- real name, and carrying nothing of the old one. The old value is gone from every table: this row is
  -- the only place it lived, and `activity_log.metadata` holds ids, not names.
  UPDATE public.profiles
  SET username     = 'deleted_user_' || left(v_user_id::text, 8),
      full_name    = '',
      display_name = NULL,
      avatar_url   = NULL,
      bio          = '',
      is_public    = false,
      deleted_at   = now(),
      updated_at   = now()
  WHERE id = v_user_id;

  -- THE PICTURE IS NOT DELETED HERE, AND CANNOT BE. Supabase refuses a direct delete on its storage
  -- tables - `42501 Direct deletion from storage tables is not allowed. Use the Storage API instead.` -
  -- which CI found at 7663175, and the same refusal would have hit the Dev apply as a runtime failure
  -- for every caller. So this function makes the picture unreachable (the column is NULL) and the
  -- object removal is the app's: `storage.remove` on `<uid>/profile_image`, tracked as required work on
  -- #226. Nobody should read this migration as erasing the image.

  DELETE FROM public.group_members WHERE user_id = v_user_id AND role <> 'owner';
  DELETE FROM public.friendships WHERE requester_id = v_user_id OR receiver_id = v_user_id;
  DELETE FROM public.notifications WHERE user_id = v_user_id;

  -- The auth row is stripped, not deleted: deleting it is exactly what cascaded the ledger. The
  -- identities go first, because an identity is what lets a provider sign-in resolve back to this user
  -- id - leaving them would let the next Google sign-in resurrect the account with its history intact.
  DELETE FROM auth.identities WHERE user_id = v_user_id;

  -- Then the sessions and refresh tokens. An access token is a signed JWT and stays valid until it
  -- expires - that is inherent to stateless tokens and no write here can shorten it - but a refresh
  -- token is a row, and a row that survives lets its holder mint new access tokens for as long as it
  -- lives. Deleting both is what makes the deletion mean something past the current hour.
  DELETE FROM auth.sessions WHERE user_id = v_user_id;

  -- `auth.refresh_tokens.user_id` is `character varying(255)` in Supabase's schema, not uuid, so this
  -- comparison has to be text-to-text: `varchar = uuid` has no operator and raises 42883, which would
  -- make the whole function fail for every caller rather than delete anything. [API] caught this at
  -- 5f942fd, where the local stub had a uuid column and the real schema does not.
  DELETE FROM auth.refresh_tokens WHERE user_id = v_user_id::text;

  -- Every field that identifies the person, not only the ones the app displays. The phone columns are
  -- the ones that were missed: an account that signed up with a number keeps `phone`,
  -- `phone_confirmed_at` and the in-flight `phone_change*` values, and the recovery and confirmation
  -- tokens are credentials in their own right. `banned_until` is set so the account cannot be signed
  -- into again even if a credential survives somewhere this function does not know about.
  UPDATE auth.users
  SET email                       = 'deleted+' || v_user_id::text || '@deleted.invalid',
      encrypted_password          = NULL,
      raw_user_meta_data          = '{}'::jsonb,
      raw_app_meta_data           = '{}'::jsonb,
      phone                       = NULL,
      phone_confirmed_at          = NULL,
      phone_change                = '',
      phone_change_token          = '',
      phone_change_sent_at        = NULL,
      email_change                = '',
      email_change_token_new      = '',
      email_change_token_current  = '',
      email_change_confirm_status = 0,
      email_change_sent_at        = NULL,
      recovery_token              = '',
      reauthentication_token      = '',
      confirmation_token          = '',
      banned_until                = 'infinity',
      updated_at                  = now()
  WHERE id = v_user_id;
END;
$function$;

-- The function is SECURITY DEFINER and was already granted to `authenticated` by #14; the CREATE OR
-- REPLACE above keeps the ACL, but the revoke is repeated because a later migration that dropped and
-- recreated it would otherwise inherit the default grants.
REVOKE ALL ON FUNCTION public.delete_my_account() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.delete_my_account() FROM anon;
GRANT EXECUTE ON FUNCTION public.delete_my_account() TO authenticated;

-- 4. Guard ------------------------------------------------------------------------------------------
DO $$
DECLARE
  v_missing text[] := ARRAY[]::text[];
  v_bad_fk text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'deleted_at'
  ) THEN
    v_missing := array_append(v_missing, 'profiles.deleted_at missing');
  END IF;

  SELECT string_agg(format('%s.%s', c.conrelid::regclass, c.conname), '; ')
    INTO v_bad_fk
  FROM pg_constraint c
  WHERE c.contype = 'f'
    AND c.confrelid = 'public.profiles'::regclass
    AND c.conname IN ('expenses_paid_by_fkey','expenses_created_by_fkey',
                      'expense_splits_user_id_fkey','settlements_from_user_fkey',
                      'settlements_to_user_fkey','settlements_created_by_fkey')
    AND c.confdeltype <> 'r';

  IF v_bad_fk IS NOT NULL THEN
    v_missing := array_append(v_missing, 'money foreign keys still cascade: ' || v_bad_fk);
  END IF;

  IF has_function_privilege('anon', 'public.delete_my_account()', 'EXECUTE') THEN
    v_missing := array_append(v_missing, 'anon can execute delete_my_account');
  END IF;

  IF NOT has_function_privilege('authenticated', 'public.delete_my_account()', 'EXECUTE') THEN
    v_missing := array_append(v_missing, 'authenticated cannot execute delete_my_account');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid = 'public.delete_my_account()'::regprocedure
      AND prosrc NOT LIKE '%DELETE FROM auth.users%'
  ) THEN
    v_missing := array_append(v_missing, 'the function still deletes the auth user');
  END IF;

  -- The two gaps [API] found in review, asserted as text so a later edit cannot quietly drop them.
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid = 'public.delete_my_account()'::regprocedure
      AND prosrc LIKE '%DELETE FROM auth.refresh_tokens%'
      AND prosrc LIKE '%DELETE FROM auth.sessions%'
      AND prosrc LIKE '%phone                       = NULL%'
      AND prosrc LIKE '%banned_until%'
  ) THEN
    v_missing := array_append(v_missing, 'the function does not revoke sessions or clear the phone fields');
  END IF;

  -- The identity fields the decision in #3 requires cleared, and the storage row that makes an uploaded
  -- picture reachable. Asserted as text so a later edit cannot quietly drop one.
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid = 'public.delete_my_account()'::regprocedure
      AND prosrc LIKE '%display_name = NULL%'
      AND prosrc LIKE '%avatar_url   = NULL%'
      AND prosrc LIKE '%CANNOT_DELETE_HAS_OPEN_BALANCES%'
      AND prosrc LIKE '%group_balances%'
      AND prosrc NOT LIKE '%DELETE FROM storage.objects%'
  ) THEN
    v_missing := array_append(v_missing, 'the function does not clear the name, guard on open balances, or still tries to delete storage rows');
  END IF;

  IF array_length(v_missing, 1) IS NOT NULL THEN
    RAISE EXCEPTION 'account deletion is not in the state #124 requires: %', array_to_string(v_missing, ', ');
  END IF;
END $$;
