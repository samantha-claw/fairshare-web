-- [DB] #250: close the client's INSERT on `groups`, and drop six policies no grant can fire.
--
-- WHY THIS EXISTS. #250 started from a comment and a grant disagreeing about whether a group owner
-- can UPDATE a membership row from the client. The grant matrix is right and the comment in
-- 20261212190000_group_members_soft_leave.sql:58 is wrong - authenticated holds SELECT only on
-- `group_members`, and driving an owner's UPDATE returns `permission denied for table group_members`.
-- Auditing the whole catalogue for that class turned up two things worth a migration.
--
-- THE LIVE GAP. `authenticated` still holds INSERT on `public.groups`, with a matching `groups_insert`
-- policy, so any authenticated user can create a group row directly - bypassing `create_group`
-- (20261212380000) entirely, including its atomicity, its friend check and its name guard. Driven on
-- the Dev copy inside a rolled-back transaction, that insert succeeded and left a group with zero
-- membership rows: the orphaned-owner shape #40 and #41 closed for membership rows, still open for the
-- group row itself. The app has called `create_group` since #295 and nothing in app/, hooks/,
-- components/ or lib/ inserts into `groups`.
--
-- THE DEAD POLICIES. Each of these exists for an operation its role cannot perform:
--
--   expenses.expenses_insert_secure              INSERT - authenticated holds SELECT only
--   friendships.friendships_insert_as_requester   INSERT - authenticated holds SELECT, UPDATE, DELETE
--   group_members.members_update_owner_roles      UPDATE - authenticated holds SELECT only
--   groups.groups_update_delete                   UPDATE - authenticated holds SELECT, INSERT, DELETE
--   notifications.notifications_delete_own        DELETE - authenticated holds SELECT, UPDATE
--
-- They are inert rather than dangerous, and that is the point: a policy that cannot fire reads like a
-- permission and is not one. Removing them changes no behaviour, which the test file proves by
-- exercising each path before and after. Every write the app does make goes through a SECURITY
-- DEFINER function - `create_group`, `add_member_to_group`, `join_group_securely`,
-- `send_friend_request`, and the expense RPCs - so no client grant or client policy is involved.
--
-- WHAT IS NOT CHANGED. SELECT on `groups` stays, because the app reads it in several places. DELETE on
-- `groups` stays, because the owner delete flow depends on it; whether that delete should be allowed
-- at all once a group holds expenses is #250's second half and a separate decision. No other table's
-- grants move. `anon` holds nothing on any table and still does.
--
-- A NOTE ON THE OLD COMMENT. The false sentence at 20261212190000:58 is corrected here rather than
-- edited in place. That migration has been applied everywhere already, and rewriting applied history
-- to fix a comment makes the chain disagree with what actually ran.

REVOKE INSERT ON TABLE public.groups FROM authenticated;

DROP POLICY IF EXISTS groups_insert ON public.groups;
DROP POLICY IF EXISTS members_update_owner_roles ON public.group_members;
DROP POLICY IF EXISTS expenses_insert_secure ON public.expenses;
DROP POLICY IF EXISTS friendships_insert_as_requester ON public.friendships;
DROP POLICY IF EXISTS groups_update_delete ON public.groups;
DROP POLICY IF EXISTS notifications_delete_own ON public.notifications;

-- Assert the end state here as well as in the tests: a later migration that re-granted INSERT on
-- `groups` or recreated one of these policies would otherwise pass silently.
DO $$
BEGIN
  IF has_table_privilege('authenticated', 'public.groups', 'INSERT') THEN
    RAISE EXCEPTION 'authenticated still holds INSERT on groups';
  END IF;
  IF NOT has_table_privilege('authenticated', 'public.groups', 'SELECT') THEN
    RAISE EXCEPTION 'authenticated lost SELECT on groups, which the app needs';
  END IF;
  IF NOT has_table_privilege('authenticated', 'public.groups', 'DELETE') THEN
    RAISE EXCEPTION 'authenticated lost DELETE on groups, which the owner delete flow needs';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'create_group'
      AND p.prosecdef
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
  ) THEN
    RAISE EXCEPTION 'create_group is missing, not SECURITY DEFINER, or not executable by authenticated';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND policyname IN ('groups_insert', 'members_update_owner_roles', 'expenses_insert_secure',
                         'friendships_insert_as_requester', 'groups_update_delete',
                         'notifications_delete_own')
  ) THEN
    RAISE EXCEPTION 'a policy that no grant can fire is still present';
  END IF;
END $$;
