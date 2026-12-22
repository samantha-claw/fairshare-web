-- Rollback for 20261222090000_cancel_settlement_codes.sql (#421).
--
-- Restores the single-code body from 20261211190000_leave_and_settlement_rpcs.sql verbatim: one
-- SELECT filtered by id, from_user and status, and one 23514 for all three outcomes. Dropping the
-- split means the app half must go back too - a client that treats P0253 as success will simply never
-- see it again, and every cancellation that is already handled reports 23514 as it used to.

CREATE OR REPLACE FUNCTION public.cancel_settlement(_settlement_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', pg_temp
AS $function$
DECLARE
  v_uid        uuid := auth.uid();
  v_settlement RECORD;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF _settlement_id IS NULL THEN
    RAISE EXCEPTION 'settlement id is required' USING ERRCODE = '22004';
  END IF;

  SELECT * INTO v_settlement
  FROM public.settlements
  WHERE id = _settlement_id AND from_user = v_uid AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Settlement not found, already processed, or not yours to cancel'
      USING ERRCODE = '23514';
  END IF;

  DELETE FROM public.settlements WHERE id = _settlement_id;

  INSERT INTO public.activity_log (group_id, user_id, action, metadata)
  VALUES (
    v_settlement.group_id,
    v_uid,
    'settlement_deleted',
    jsonb_build_object(
      'settlement_id', _settlement_id,
      'amount', v_settlement.amount,
      'to_user', v_settlement.to_user,
      'type', 'settlement'
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.cancel_settlement(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_settlement(uuid) TO authenticated;
