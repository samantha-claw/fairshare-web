-- Rollback for 20261217134000_close_client_group_insert_and_dead_policies.
--
-- Restores the exact prior state: the INSERT grant on `groups` and the six policies, with the
-- definitions read from the live catalogue before the change rather than retyped from memory.
--
-- Read this before running it. Restoring the grant re-opens the gap the migration closes: any
-- authenticated user can create a group row with no membership row, bypassing `create_group`. The five
-- policies are inert and restoring them changes nothing, but the `groups_insert` policy only matters
-- once the grant is back.

GRANT INSERT ON TABLE public.groups TO authenticated;

CREATE POLICY groups_insert ON public.groups
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((auth.uid() = owner_id));

CREATE POLICY groups_update_delete ON public.groups
  AS PERMISSIVE FOR UPDATE TO authenticated
  USING ((owner_id = auth.uid()));

CREATE POLICY members_update_owner_roles ON public.group_members
  AS PERMISSIVE FOR UPDATE TO authenticated
  USING (is_owner_of(group_id))
  WITH CHECK ((is_owner_of(group_id) AND (role <> 'owner'::group_role)));

CREATE POLICY expenses_insert_secure ON public.expenses
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (((created_by = auth.uid()) AND (paid_by = auth.uid()) AND is_active_member_of(group_id, auth.uid())));

CREATE POLICY friendships_insert_as_requester ON public.friendships
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((requester_id = auth.uid()));

CREATE POLICY notifications_delete_own ON public.notifications
  AS PERMISSIVE FOR DELETE TO authenticated
  USING ((auth.uid() = user_id));
