-- [DB] Rollback for 20261212310000_rejoin_requires_live_account.sql.
--
-- Restores the two function bodies verbatim as they were before that migration, so a membership can be
-- revived for an account that has been deleted or anonymised again - by the owner adding them, or by
-- the account's own still-valid token using an invite link. No data is touched in either direction: the
-- migration only ever added a refusal, it never rewrote a row.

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

    -- ── Guard 5: Target user must be a FRIEND of the caller ──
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

    -- ── Guard 6: Target must not already be an active member ──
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
