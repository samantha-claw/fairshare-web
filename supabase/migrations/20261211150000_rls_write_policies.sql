-- [DB] #17: RLS write policies that are unsafe the moment table grants return.
--
-- None of these policies can be reached today because anon and authenticated hold no table
-- privileges (#14). Restoring the grants makes all of them live, so they are fixed first. Each
-- policy below is derived from what the app actually does, not from what looks tidy: the call sites
-- are named in the comment above each change.

-- 1. profiles: the blanket read.
--
-- profiles_read_all_authenticated is SELECT USING (true) for authenticated, which makes the
-- contextual policy pointless and exposes every profile row (username, full name, display name,
-- avatar, bio, is_public) to any signed-in user.
--
-- What the app reads, from its call sites:
--   dashboard-shell.tsx, settings page, use-profile-edit.ts  -> own row (id = auth.uid())
--   use-create-group.ts                                      -> accepted friends (friendships)
--   join-group-confirm-modal.tsx                             -> the owner of a group being previewed
-- The first two are covered by profiles_select_own and profiles_select_contextual. The third is
-- covered by change 5 below, which puts the owner's name on the invite-preview RPC instead of
-- widening this table.
DROP POLICY IF EXISTS profiles_read_all_authenticated ON public.profiles;

-- 2. settlements: the recipient rewriting the amount.
--
-- settlements_update_recipient_only lets the recipient change amount, group_id, created_by and
-- status on a pending settlement before approving it, including setting status = 'completed'
-- directly. Nothing pins the amount to what the sender proposed.
--
-- What the app does: hooks/group/use-group-settlements.ts inserts a pending settlement, deletes its
-- own pending settlement, and answers one by calling respond_to_settlement, which is SECURITY
-- DEFINER and owns the pending -> completed/rejected transition. There is no client UPDATE on this
-- table anywhere in app/, components/, hooks/ or lib/.
--
-- So the UPDATE policy is removed rather than narrowed. With no UPDATE policy, RLS denies UPDATE
-- outright once grants return, and the only path to the transition is the RPC.
DROP POLICY IF EXISTS settlements_update_recipient_only ON public.settlements;

-- 2b. settlements: the insert allowed a forged sender.
--
-- The existing policy checks created_by and group membership but not from_user, so a crafted insert
-- could record a settlement in someone else's name, or addressed to a non-member. It also allowed a
-- settlement that arrives already completed. The app only ever inserts its own pending row.
DROP POLICY IF EXISTS settlements_insert_members ON public.settlements;
CREATE POLICY settlements_insert_members ON public.settlements
  FOR INSERT TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND from_user = auth.uid()
    AND to_user <> from_user
    AND status = 'pending'
    AND EXISTS (
      SELECT 1 FROM public.group_members gm
      WHERE gm.group_id = settlements.group_id AND gm.user_id = auth.uid()
    )
    AND EXISTS (
      SELECT 1 FROM public.group_members gm2
      WHERE gm2.group_id = settlements.group_id AND gm2.user_id = settlements.to_user
    )
  );

-- 3. expense_splits: client INSERT removed.
--
-- splits_insert_members allows any member of the expense's group to insert a split for any user on
-- any expense in that group, and the insert trigger writes it straight into balances.
--
-- What the app does: one SELECT in hooks/use-profile.ts for the caller's own splits. Splits are
-- written only by add_expense_custom_split and edit_expense_custom_split, both SECURITY DEFINER, so
-- they do not need a policy to write.
DROP POLICY IF EXISTS splits_insert_members ON public.expense_splits;

-- 4. activity_log: the client could write any action.
--
-- activity_log_insert_own pins user_id to the caller and the group to one they belong to, but leaves
-- action and metadata free, so any member could plant an audit entry for anything.
--
-- What the app writes: exactly two actions, both from hooks/group/use-group-settlements.ts,
-- settlement_initiated and settlement_deleted. Every other action in the enum is written by a
-- trigger (expense_added, expense_deleted, member_added, member_removed, settlement_recorded).
DROP POLICY IF EXISTS activity_log_insert_own ON public.activity_log;
CREATE POLICY activity_log_insert_own ON public.activity_log
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND action IN ('settlement_initiated', 'settlement_deleted')
    AND EXISTS (
      SELECT 1 FROM public.group_members gm
      WHERE gm.group_id = activity_log.group_id AND gm.user_id = auth.uid()
    )
  );

-- 5. The invite preview carries the group owner's name.
--
-- Dropping the blanket profiles read leaves the join modal with no way to name the owner of a group
-- it is previewing: the reader is not a member and usually not a friend. The preview RPC already
-- exists for exactly this moment and is SECURITY DEFINER, so the name belongs on its result rather
-- than in a wider profiles policy.
--
-- The return type changes, so the function is dropped and recreated, and the EXECUTE grants from
-- #13 are restored in the same statement block.
DROP FUNCTION IF EXISTS public.get_group_preview_with_token(uuid, uuid);
CREATE FUNCTION public.get_group_preview_with_token(p_group_id uuid, p_token uuid)
RETURNS TABLE(
  id uuid,
  name text,
  currency text,
  owner_id uuid,
  owner_display_name text,
  owner_avatar_url text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
BEGIN
  RETURN QUERY
  SELECT g.id, g.name, g.currency, g.owner_id,
         p.display_name, p.avatar_url
  FROM groups g
  LEFT JOIN profiles p ON p.id = g.owner_id
  WHERE g.id = p_group_id
    AND g.invite_token = p_token;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid or expired invite token';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.get_group_preview_with_token(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_group_preview_with_token(uuid, uuid) TO authenticated, service_role;

-- Guard: runs on every apply. It asserts the shape of these four tables' policies, so a later
-- migration cannot quietly put the blanket read, the client INSERT or the recipient UPDATE back.
DO $$
DECLARE
  v_count integer;
BEGIN
  -- No policy anywhere in public may be a literal true.
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND (qual = 'true' OR with_check = 'true')
  ) THEN
    RAISE EXCEPTION 'a policy in public uses USING (true) or WITH CHECK (true)';
  END IF;

  -- profiles: no blanket read.
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'profiles'
      AND policyname = 'profiles_read_all_authenticated'
  ) THEN
    RAISE EXCEPTION 'profiles_read_all_authenticated still exists';
  END IF;

  -- settlements: no UPDATE policy, because the transition belongs to respond_to_settlement.
  SELECT count(*) INTO v_count FROM pg_policies
  WHERE schemaname = 'public' AND tablename = 'settlements' AND cmd = 'UPDATE';
  IF v_count > 0 THEN
    RAISE EXCEPTION 'settlements still has an UPDATE policy; the transition must go through respond_to_settlement';
  END IF;

  -- expense_splits: no client INSERT.
  SELECT count(*) INTO v_count FROM pg_policies
  WHERE schemaname = 'public' AND tablename = 'expense_splits' AND cmd = 'INSERT';
  IF v_count > 0 THEN
    RAISE EXCEPTION 'expense_splits still has an INSERT policy; splits are written by the SECURITY DEFINER RPCs';
  END IF;

  -- activity_log: the client INSERT policy must name the two actions it may write.
  SELECT count(*) INTO v_count FROM pg_policies
  WHERE schemaname = 'public' AND tablename = 'activity_log' AND cmd = 'INSERT'
    AND with_check LIKE '%settlement_initiated%'
    AND with_check LIKE '%settlement_deleted%';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'activity_log INSERT policy does not restrict the client to its two actions';
  END IF;

  -- The preview RPC keeps its grant after being recreated.
  IF NOT has_function_privilege('authenticated', 'public.get_group_preview_with_token(uuid, uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated lost EXECUTE on the invite preview RPC';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     AND has_function_privilege('anon', 'public.get_group_preview_with_token(uuid, uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon can execute the invite preview RPC';
  END IF;
END
$$;
