-- [API] rollback for 20261211190000_leave_and_settlement_rpcs.sql
--
-- A rollback puts the database back where it was, not where it should be. While it is applied, #28 is
-- open again: a member can leave a group owing money by deleting their own group_members row, and any
-- signed-in member can insert a settlement in any name, with any amount and any status, plus an
-- activity_log row to match. It also reopens the search_path pin and the NULL guard on
-- respond_to_settlement (part of #18), and restores #17's INSERT policies, which the app no longer
-- uses because its two writes go through the RPCs dropped below.

DROP FUNCTION IF EXISTS public.leave_group(uuid);
DROP FUNCTION IF EXISTS public.create_settlement(uuid, uuid, numeric);
DROP FUNCTION IF EXISTS public.cancel_settlement(uuid);

-- respond_to_settlement back to the 2026-12-10 baseline body, unpinned, with no NULL guard and no
-- amount re-check.
CREATE OR REPLACE FUNCTION public.respond_to_settlement(p_settlement_id uuid, p_action text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_settlement RECORD;
BEGIN
  IF p_action NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'Invalid action. Must be "approve" or "reject".';
  END IF;

  SELECT * INTO v_settlement
  FROM settlements
  WHERE id = p_settlement_id
  AND to_user = auth.uid()
  AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Settlement not found, already processed, or you are not the recipient.';
  END IF;

  IF p_action = 'approve' THEN
    UPDATE settlements
    SET status = 'completed', settled_at = NOW()
    WHERE id = p_settlement_id;

    INSERT INTO activity_log (group_id, user_id, action, metadata)
    VALUES (
      v_settlement.group_id,
      auth.uid(),
      'settlement_approved',
      jsonb_build_object(
        'settlement_id', p_settlement_id,
        'amount', v_settlement.amount,
        'from_user', v_settlement.from_user
      )
    );
  ELSE
    UPDATE settlements
    SET status = 'rejected'
    WHERE id = p_settlement_id;

    INSERT INTO activity_log (group_id, user_id, action, metadata)
    VALUES (
      v_settlement.group_id,
      auth.uid(),
      'settlement_rejected',
      jsonb_build_object(
        'settlement_id', p_settlement_id,
        'amount', v_settlement.amount,
        'from_user', v_settlement.from_user
      )
    );
  END IF;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.respond_to_settlement(uuid, text) TO authenticated;

-- The client DELETE policy for a member cancelling their own pending settlement, as the baseline had it.
CREATE POLICY settlement_sender_cancel ON public.settlements
  FOR DELETE TO authenticated
  USING (auth.uid() = from_user AND status = 'pending'::settlement_status);

-- The client DELETE policy for a member leaving, as the baseline had it.
CREATE POLICY group_members_leave_non_owner ON public.group_members
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id AND NOT is_owner_of(group_id));

-- #17's INSERT policies, as #17 wrote them. Not the 2026-12-10 versions: restoring those would silently
-- undo #17's narrowing (created_by-only check on settlements, free action on activity_log).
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
