-- [DB] #41: one write path for group membership.
--
-- THE PROBLEM. Two code paths add a membership row and they do not behave the same.
-- `add_member_to_group` is the rule: owner-only, SECURITY DEFINER, and it clears `left_at` when an
-- owner re-adds a friend who had left, so a re-add actually undoes the leave. `hooks/use-create-group.ts`
-- instead upserts `group_members` straight from the browser with `ignoreDuplicates: true`, which leaves
-- an existing row untouched - so a re-add through that path cannot undo a leave, and it never runs the
-- RPC's checks at all. Two paths for one rule means one of them is wrong (#41).
--
-- WHAT THIS DOES. Revokes INSERT on `group_members` from `authenticated`, and drops the INSERT policy
-- that existed only to admit that write. After this the only way a client can create a membership row
-- is through `add_member_to_group`, or through `join_group_securely` for an invite holder. Both are
-- SECURITY DEFINER and owned by the migration role, so neither is affected by the revoke and neither
-- is stopped by RLS.
--
-- SEQUENCING, and it is the whole risk of this migration. This must not reach a deployed environment
-- before the hook stops writing directly: with INSERT revoked and the upsert still in place, group
-- creation fails at the membership step. The failure is loud rather than half-made - the hook discards
-- the group row and reports a failed creation (its own comment at use-create-group.ts:305-311 says
-- why) - but it is still a broken creation flow. The app half is [API]'s file; this is the database half,
-- and the two have to land together or the app half first.
--
-- THE OTHER SHAPE, for the record. Leave INSERT granted and add a BEFORE INSERT trigger that refuses a
-- direct insert unless a flag set by the RPC is present. That keeps creation working while the hook is
-- fixed, at the cost of a guard that has to be maintained and a flag nobody reading the schema can see.
-- The revoke is the honest end state; the trigger is the option if the hook cannot move in the same
-- window. Choosing between them is LEAD's, and #41's PR body says so.
--
-- What this does not change: SELECT on `group_members` (the app reads it in four places), DELETE (no
-- grant, and removal is the RPC's job), or any RPC.

REVOKE INSERT ON TABLE public.group_members FROM authenticated;
REVOKE INSERT ON TABLE public.group_members FROM anon;

-- The policy admitted exactly the write that is now impossible. Leaving it would leave a policy that
-- no grant can fire, which is the same dead-policy confusion #250 is about.
DROP POLICY IF EXISTS members_insert_owner ON public.group_members;

-- Assert the end state here as well as in the tests, because a later migration that re-granted INSERT
-- would otherwise pass silently.
DO $$
BEGIN
  IF has_table_privilege('authenticated', 'public.group_members', 'INSERT') THEN
    RAISE EXCEPTION 'authenticated still holds INSERT on group_members';
  END IF;
  IF has_table_privilege('anon', 'public.group_members', 'INSERT') THEN
    RAISE EXCEPTION 'anon still holds INSERT on group_members';
  END IF;
  IF NOT has_table_privilege('authenticated', 'public.group_members', 'SELECT') THEN
    RAISE EXCEPTION 'authenticated lost SELECT on group_members, which the app needs';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'add_member_to_group'
      AND p.prosecdef
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
  ) THEN
    RAISE EXCEPTION 'add_member_to_group is missing, not SECURITY DEFINER, or not executable by authenticated';
  END IF;
END $$;
