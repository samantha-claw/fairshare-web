-- [DB] rollback for 20261211150000_rls_write_policies.sql
--
-- Puts the four policies and the preview RPC back exactly as the baseline had them, including the
-- wide ones this migration removed. While it is applied, #17 is open again: the recipient of a
-- pending settlement can rewrite its amount, any group member can insert splits on someone else's
-- expense, the audit log accepts forged actions, and every authenticated user can read every
-- profile row.

-- profiles: blanket read restored.
CREATE POLICY profiles_read_all_authenticated ON public.profiles
  FOR SELECT TO authenticated
  USING (true);

-- settlements: recipient UPDATE restored.
CREATE POLICY settlements_update_recipient_only ON public.settlements
  FOR UPDATE TO authenticated
  USING ((auth.uid() = to_user) AND (status = 'pending'::settlement_status))
  WITH CHECK ((auth.uid() = to_user) AND (from_user <> auth.uid()));

-- settlements: INSERT restored to its previous shape.
DROP POLICY IF EXISTS settlements_insert_members ON public.settlements;
CREATE POLICY settlements_insert_members ON public.settlements
  FOR INSERT TO authenticated
  WITH CHECK (
    (created_by = auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.group_members gm
      WHERE gm.group_id = settlements.group_id AND gm.user_id = auth.uid()
    )
  );

-- expense_splits: client INSERT restored.
CREATE POLICY splits_insert_members ON public.expense_splits
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.expenses e
      JOIN public.group_members gm ON gm.group_id = e.group_id
      WHERE e.id = expense_splits.expense_id AND gm.user_id = auth.uid()
    )
  );

-- activity_log: unrestricted action restored.
DROP POLICY IF EXISTS activity_log_insert_own ON public.activity_log;
CREATE POLICY activity_log_insert_own ON public.activity_log
  FOR INSERT TO authenticated
  WITH CHECK (
    (user_id = auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.group_members gm
      WHERE gm.group_id = activity_log.group_id AND gm.user_id = auth.uid()
    )
  );

-- The preview RPC back to four columns, as the baseline defined it. It carried no pinned
-- search_path there; that is #18's problem, not this rollback's.
DROP FUNCTION IF EXISTS public.get_group_preview_with_token(uuid, uuid);
CREATE FUNCTION public.get_group_preview_with_token(p_group_id uuid, p_token uuid)
RETURNS TABLE(id uuid, name text, currency text, owner_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  RETURN QUERY
  SELECT g.id, g.name, g.currency, g.owner_id
  FROM groups g
  WHERE g.id = p_group_id
    AND g.invite_token = p_token;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid or expired invite token';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.get_group_preview_with_token(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_group_preview_with_token(uuid, uuid) TO authenticated, service_role;
