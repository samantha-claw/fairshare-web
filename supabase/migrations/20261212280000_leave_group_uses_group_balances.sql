-- [DB] #229: leave_group asks group_balances instead of computing the money rule a second time.
--
-- WHAT WAS WRONG. `leave_group` carried its own copy of the balance arithmetic - paid, owed, sent,
-- received, bucketed by currency - which is the same quantity `public.group_balances(_group_id)`
-- computes and every reader of a balance displays. Two implementations of one rule, and the copy
-- inside this function is the one that decides whether a member may leave.
--
-- That is the drift shape this schema has already paid for once: `20261212150000` had to fix this
-- very block, because it credited every settlement to the group's current currency while
-- `group_balances` bucketed each settlement by its own. The two disagreed on any group that changed
-- currency after a settlement was stamped. The fix made them agree by hand; this migration removes
-- the second copy so they cannot disagree again.
--
-- WHY IT MATTERS NOW. `delete_my_account` (#215) refuses on a non-zero balance and calls
-- `group_balances` for it. That makes two callers of the shared definition and one inline copy: if
-- they ever diverge, a user is refused deletion while being allowed to leave the same group, or the
-- reverse, and both look like a bug in the deletion rule rather than in `leave_group`.
--
-- WHAT CHANGES. Only the balance block. The function's other behaviour is unchanged and deliberate:
--
--   * not authenticated            -> 42501 'Not authenticated'
--   * NULL group id                -> 22004 'group id is required'
--   * not an active member         -> no-op, the desired end state already holds (#87's decision)
--   * the caller owns the group    -> 42501 'The group owner cannot leave the group'
--   * any non-zero currency bucket -> 23514 'Your balance in this group is not settled: <amount> <currency>'
--   * otherwise                    -> `left_at = now()` on the caller's own row (soft leave, #15)
--
-- The active-member check stays where it is, and it is not redundant with `group_balances`' own
-- guard: that guard admits any membership row, including one that has already left, because a former
-- member must still be able to read the ledger their money is in. Leaving is a question only an
-- active member asks, so this function keeps asking it first.
--
-- The message keeps the amount and the currency in the same order and with the same `round(..., 2)`,
-- so the app's rendering is unaffected. When more than one bucket is non-zero the currency named is
-- now chosen deterministically (`ORDER BY currency`) instead of by whatever row the planner returned
-- first; the previous form had no ORDER BY, so the name could vary between calls for the same state.
--
-- No signature, error code, message shape or grant changes. The rollback restores the previous
-- definition verbatim.

CREATE OR REPLACE FUNCTION public.leave_group(_group_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid      uuid := auth.uid();
  v_owner    uuid;
  v_currency text;
  v_net      numeric;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF _group_id IS NULL THEN
    RAISE EXCEPTION 'group id is required' USING ERRCODE = '22004';
  END IF;

  -- Not an active member: the desired end state already holds, so this is a no-op rather than an
  -- error. Same decision as #87's remove_member_from_group.
  IF NOT EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = _group_id AND gm.user_id = v_uid AND gm.left_at IS NULL
  ) THEN
    RETURN;
  END IF;

  SELECT g.owner_id INTO v_owner FROM public.groups g WHERE g.id = _group_id;

  IF v_owner = v_uid THEN
    RAISE EXCEPTION 'The group owner cannot leave the group' USING ERRCODE = '42501';
  END IF;

  -- The money rule is `group_balances`' (#229). One definition, asked here rather than repeated, so
  -- a member's leave and every other reader of their balance cannot disagree. The message names the
  -- currency the same way it always has, because that is what the app renders.
  SELECT gb.currency, gb.net_balance
    INTO v_currency, v_net
  FROM public.group_balances(_group_id) AS gb
  WHERE gb.user_id = v_uid
    AND gb.net_balance <> 0
  ORDER BY gb.currency
  LIMIT 1;

  IF v_net IS NOT NULL THEN
    RAISE EXCEPTION 'Your balance in this group is not settled: % %', round(v_net, 2), v_currency
      USING ERRCODE = '23514';
  END IF;

  -- Soft leave (#15, docs/DECISIONS.md "Soft leave"): the row stays and records when the member left,
  -- so their expenses and splits keep a name and their balances stay visible until they are settled.
  UPDATE public.group_members
  SET left_at = now()
  WHERE group_id = _group_id AND user_id = v_uid AND left_at IS NULL;
END;
$function$;
