-- [DB] #250: a membership is reactivated only for an account that is not deleted.
--
-- THE DECISION. A departed member can come back, by being added or by using an invite link, and their
-- membership reactivates on the same row with `left_at = NULL` so their old expense history stays
-- intact and no second row appears. That same-row behaviour already existed. The owner's decision adds
-- one condition that did not: the account must not be deleted or anonymised.
--
-- WHAT WAS WRONG. Neither function that can revive a membership looked at `profiles.deleted_at`.
-- Measured on a fresh chain from `main`, with a profile anonymised exactly as `delete_my_account()`
-- leaves it:
--
--   add_member_to_group   -> ok, left_at cleared on the departed row
--   join_group_securely   -> ok, left_at cleared on the departed row
--
-- Both are real. `delete_my_account()` deletes the friendships, so the add path needs an accepted
-- friendship to exist at the time of the call - but nothing in the function checks, so the guard
-- belongs in the function rather than resting on another table's state. The join path needs no such
-- help: a deleted account's access token stays valid until it expires (recorded in
-- `20261212260000`), and until then that token can call `join_group_securely` and bring the account
-- back into a group it was removed from.
--
-- WHAT THIS DOES. `assert_account_not_deleted` - the guard `20261212290000` added for the money and
-- membership writes - is called from both functions, so the refusal is the same legible one the client
-- already handles elsewhere: SQLSTATE `23514`, message `CANNOT_ADD_DELETED_ACCOUNT`, and a DETAIL
-- naming the account and the path.
--
--   add_member_to_group   checks the target, after the existence check and before the friendship check
--   join_group_securely   checks the caller, after the token is validated and before the membership is
--                         touched, so an invalid link still reports as an invalid link
--
-- WHAT IT DOES NOT DO. It does not touch the same-row reactivation for a live account, which is the
-- decided behaviour and stays exactly as it was. It does not delete, rewrite or backfill any row: a
-- membership a deleted account already revived stays as it is, and the ledger keeps every row that
-- names it. It changes no signature, grant or policy.
--
-- The rollback restores the two previous bodies verbatim.

-- 1. the owner adds a member ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.add_member_to_group(_group_id uuid, _user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_caller_id UUID := auth.uid();
BEGIN
    -- ── Guard 1: Caller must be authenticated ──
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    -- ── Guard 2: Cannot add yourself ──
    IF _user_id = v_caller_id THEN
        RAISE EXCEPTION 'You cannot add yourself to the group.';
    END IF;

    -- ── Guard 3: Only the group OWNER can add members ──
    IF NOT EXISTS (
        SELECT 1 FROM public.groups
        WHERE id = _group_id
          AND owner_id = v_caller_id
    ) THEN
        RAISE EXCEPTION 'Only the group owner can add members.';
    END IF;

    -- ── Guard 4: Target user must exist ──
    IF NOT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = _user_id
    ) THEN
        RAISE EXCEPTION 'User not found.';
    END IF;

    -- ── Guard 5: Target account must not be deleted (#250) ──
    -- A departed member may come back; a deleted one may not, whatever row they left behind.
    PERFORM public.assert_account_not_deleted(_user_id, 'add_member_to_group');

    -- ── Guard 6: Target user must be a FRIEND of the caller ──
    IF NOT EXISTS (
        SELECT 1 FROM public.friendships
        WHERE status = 'accepted'
          AND (
            (requester_id = v_caller_id AND receiver_id = _user_id)
            OR
            (receiver_id = v_caller_id AND requester_id = _user_id)
          )
    ) THEN
        RAISE EXCEPTION 'You can only add your friends to the group.';
    END IF;

    -- ── Guard 7: Target must not already be an active member ──
    IF EXISTS (
        SELECT 1 FROM public.group_members
        WHERE group_id = _group_id
          AND user_id = _user_id
          AND left_at IS NULL
    ) THEN
        RAISE EXCEPTION 'User is already a member of this group.';
    END IF;

    -- ── All checks passed — add the member, reusing a row they left behind ──
    UPDATE public.group_members
    SET left_at = NULL, joined_at = now(), role = 'member'
    WHERE group_id = _group_id AND user_id = _user_id AND left_at IS NOT NULL;

    IF NOT FOUND THEN
        INSERT INTO public.group_members (group_id, user_id, role)
        VALUES (_group_id, _user_id, 'member');
    END IF;
END;
$function$;

-- 2. the invite link -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.join_group_securely(p_group_id uuid, p_token uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- Validate token
  IF NOT EXISTS (
    SELECT 1 FROM groups
    WHERE id = p_group_id AND invite_token = p_token
  ) THEN
    RAISE EXCEPTION 'Invalid or expired invite link.';
  END IF;

  -- #250: a deleted account may hold a valid token until it expires, so the token is not the only
  -- thing to check. Refused before the membership is touched, and after the token check so an invalid
  -- link still reports as an invalid link.
  PERFORM public.assert_account_not_deleted(auth.uid(), 'join_group_securely');

  -- Check not already an active member
  IF EXISTS (
    SELECT 1 FROM group_members
    WHERE group_id = p_group_id AND user_id = auth.uid() AND left_at IS NULL
  ) THEN
    RAISE EXCEPTION 'You are already a member of this group.';
  END IF;

  -- Rejoining reuses the row the member left behind rather than inserting a second one: the unique
  -- (group_id, user_id) constraint stays, and the history of the earlier membership is not lost.
  UPDATE group_members
  SET left_at = NULL, joined_at = now(), role = 'member'
  WHERE group_id = p_group_id AND user_id = auth.uid() AND left_at IS NOT NULL;

  IF NOT FOUND THEN
    INSERT INTO group_members (group_id, user_id, role)
    VALUES (p_group_id, auth.uid(), 'member');
  END IF;
END;
$function$;

-- Grants are unchanged by CREATE OR REPLACE; restated so the file reads as the whole contract.
REVOKE ALL ON FUNCTION public.add_member_to_group(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.join_group_securely(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_member_to_group(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_group_securely(uuid, uuid) TO authenticated;
