-- [DB] #421: cancelling a settlement that is already gone, or no longer pending, gets its own code.
--
-- THE PROBLEM. `cancel_settlement` raised 23514 for three different situations in one sentence: the
-- settlement does not exist, it was already cancelled or approved, or it belongs to someone else. The
-- client cannot tell them apart, so it treats all three as failure - and the second person to cancel
-- the same pending settlement, or the same person on a second device, is told the cancel failed while
-- the row stays on screen until something else refreshes the list. That is #84's defect one handler
-- over, and the app cannot fix it alone: mapping 23514 to success would also swallow a real refusal.
--
-- THE SPLIT. Two of the three mean "there is nothing pending of yours to cancel" and one means "that
-- is not yours":
--
--   * the row is not there                -> P0253
--   * the row is there, not pending       -> P0253
--   * the row is there, another user's    -> 23514, which stays a real refusal
--
-- P0253 is a dedicated code in the user-defined P0 class, the same reasoning as #92's P0092 (the
-- pending-settlement cap) and #55's P0252 (the group delete guard): the app maps a code instead of
-- matching prose. P0002 was the other candidate, because `delete_expense` raises it for "already
-- gone", but this is not quite that - a settlement can be present and still uncancellable - and a
-- distinct code keeps the two handlers from having to mean the same thing.
--
-- WHAT THE CALLER LEARNS. The split makes "no such row" and "already processed" the same answer, so a
-- caller cannot tell those apart, but it does separate both from "not yours", which the old single
-- code did not. Settlement ids are UUIDs handed to the two participants, so probing another user's
-- settlement is not a practical attack, and the alternative - reporting someone else's settlement as
-- cancelled - is worse than the disclosure.
--
-- NO OTHER BEHAVIOUR CHANGES. The row is still locked FOR UPDATE before anything is decided, the
-- delete and the `settlement_deleted` activity entry are the same, and the grants are unchanged.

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

  -- By id alone, so the branches below can tell "not yours" from "not there". The row is locked
  -- before any decision is made, as it was when the filter was in the WHERE clause.
  SELECT * INTO v_settlement
  FROM public.settlements
  WHERE id = _settlement_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'There is no settlement to cancel'
      USING ERRCODE = 'P0253',
            DETAIL = format('settlement_id=%s', _settlement_id);
  END IF;

  IF v_settlement.from_user <> v_uid THEN
    RAISE EXCEPTION 'Settlement not yours to cancel'
      USING ERRCODE = '23514',
            DETAIL = format('settlement_id=%s', _settlement_id);
  END IF;

  IF v_settlement.status <> 'pending' THEN
    RAISE EXCEPTION 'That settlement is already %', v_settlement.status
      USING ERRCODE = 'P0253',
            DETAIL = format('settlement_id=%s status=%s', _settlement_id, v_settlement.status);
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
