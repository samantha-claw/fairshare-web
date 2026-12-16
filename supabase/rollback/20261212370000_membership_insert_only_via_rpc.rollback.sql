-- Rollback for 20261212370000_membership_insert_only_via_rpc.sql.
--
-- Puts back exactly what the migration took away: the INSERT grant for `authenticated` and the policy
-- that admitted the direct write. Nothing else in the migration needs undoing - it wrote no rows and
-- dropped no data.
--
-- Rolling this back re-opens #41: the browser can create membership rows directly again, bypassing
-- `add_member_to_group` and its re-add behaviour. That is the point of a rollback, but it should be a
-- deliberate act, not a reflex.

GRANT INSERT ON TABLE public.group_members TO authenticated;

CREATE POLICY members_insert_owner ON public.group_members
  FOR INSERT TO authenticated
  WITH CHECK (is_owner_of(group_id));
