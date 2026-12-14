-- [DB] #175: drop `decline_friend_request(uuid)`, the dead second implementation of decline.
--
-- The function has existed since the baseline migration, `SECURITY DEFINER`, and it is unreachable by
-- design and by accident at the same time:
--
--   * Not granted. `authenticated` calling it on a fresh chain gets `42501 permission denied for
--     function`, and it is absent from the grant list in `20261211140000_revoke_public_execute.sql`.
--   * Not called. No reference in `app/`, `components/`, `hooks/` or `lib/`. The app's decline is a
--     client `DELETE` on `friendships` filtered by `id`, `receiver_id` and `status = 'pending'`.
--   * Not tested. Nothing under `supabase/tests/` names it.
--
-- The reason it is worth removing rather than keeping dark: its `WHERE` clause deletes by id and
-- membership alone, with no `status` filter, so a granted call would delete an accepted friendship as
-- well as a pending request, from either side. That is a second, wider rule for a decision the table
-- policy already makes - `friendships_delete_own` plus the app's own filter - and it would bypass RLS
-- to do it. A function that is only safe because nobody granted it is a hazard waiting for a grant.
--
-- The alternative considered in #175 was to keep it and record in `docs/DECISIONS.md` that the table
-- path is canonical. The drop is taken instead, because documenting "do not grant this" leaves the
-- wider rule in the catalogue for the next reader to find and trust. `docs/DECISIONS.md` records the
-- drop, so the decision is still on the record, and the rollback below restores the function exactly
-- if anyone needs it back.
--
-- Nothing else references it: no trigger, no view, no other function body, and the baseline rollback
-- already drops it by name.

DROP FUNCTION IF EXISTS public.decline_friend_request(uuid);

-- Guard: absent from the catalogue, and the client path it duplicated is still the only one.
DO $$
BEGIN
  IF to_regprocedure('public.decline_friend_request(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'decline_friend_request(uuid) still exists after the drop (#175)';
  END IF;

  -- The canonical path has to survive this migration: a pending request is deleted by the receiver
  -- through the table, and if the grant or the policy were missing, #175 would have removed the only
  -- working implementation instead of the dead one.
  IF NOT has_table_privilege('authenticated', 'public.friendships', 'DELETE') THEN
    RAISE EXCEPTION 'authenticated cannot DELETE friendships, so dropping the RPC would remove decline entirely (#175)';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'friendships' AND cmd = 'DELETE'
  ) THEN
    RAISE EXCEPTION 'friendships has no DELETE policy (#175)';
  END IF;
END $$;
