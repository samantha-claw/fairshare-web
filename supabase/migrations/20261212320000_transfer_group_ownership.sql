-- [DB] #252: transferring ownership of a group, decided and signed off by the owner.
--
-- THE DECISION. A full flow inside the app, not a manual database transfer: the owner picks any active
-- member from group settings - not deleted, not someone who has left - and hands them the group through
-- one RPC with a confirmation. Afterwards the old owner can leave or delete their account normally,
-- without deleting a group other people are using.
--
-- WHY IT NEEDED A FUNCTION AT ALL. Until now nothing wrote `groups.owner_id` after `create_new_group`,
-- `authenticated` holds no UPDATE on `groups` (so `groups_update_delete` is inert), and
-- `members_update_owner_roles` refuses `role = 'owner'` in its WITH CHECK. An owner had no way out
-- except deleting the group, and `CANNOT_DELETE_OWNS_GROUPS` - which reads
-- `group_members.role = 'owner'` - blocked deleting the account instead. That is #252.
--
-- WHAT THIS DOES, in one transaction:
--
--   1. locks the group row, so two transfers of the same group serialize;
--   2. refuses anything but the current owner;
--   3. refuses a target who is deleted, or who has no active membership;
--   4. sets `groups.owner_id`, promotes the new owner's membership row to `owner`, and demotes the old
--      owner's row to `member` - immediately, in the same transaction, which is what releases
--      CANNOT_DELETE_OWNS_GROUPS for them and keeps the group at exactly one owner;
--   5. records the transfer in `activity_log` as `ownership_transferred`, naming both sides, so the
--      whole group can see it.
--
-- NO NOTIFICATION. App notifications are out of scope for this sprint by the owner's decision, so this
-- function writes none and leaves no hook implying one is coming. The activity log is the record.
--
-- THE ERROR CONTRACT, which the settings UI is built against:
--
--   any returned error means ownership did not change - the function is one transaction, so there is no
--   intermediate state. The only unknown outcome is no response at all, and then the client re-reads the
--   group rather than assuming.
--
--   NO_SUCH_GROUP                   42501  the caller cannot see the group, or is not signed in
--   NOT_GROUP_OWNER                 42501  the caller is a member but not the owner
--   CANNOT_TRANSFER_TO_SELF         23514  target is the caller
--   CANNOT_TRANSFER_TO_DELETED_ACCOUNT 23514  target's profile is deleted or anonymised
--   CANNOT_TRANSFER_TO_NON_MEMBER   23514  target has no active membership in this group
--
-- THE RETURN VALUE. Confirmed server data, so the UI can name the new owner without a second call:
-- group id, new owner id, their username, and their display name. `display_name` is nullable in this
-- schema and stays nullable here - the function does not invent a fallback name. The username is
-- returned alongside it so the client has a stable thing to show when the display name is NULL.
--
-- `ownership_transferred` is a new value on `activity_action`. Additive: existing rows and existing
-- values are untouched, and anything that renders the activity feed needs to handle it.
--
-- No data is backfilled, no money row is read or written, and no other function changes.

ALTER TYPE public.activity_action ADD VALUE IF NOT EXISTS 'ownership_transferred';

-- 1. the transfer ---------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.transfer_group_ownership(p_group_id uuid, p_new_owner_id uuid)
 RETURNS TABLE(group_id uuid, new_owner_id uuid, new_owner_username text, new_owner_display_name text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller      uuid := auth.uid();
  v_old_owner   uuid;
  v_old_username text;
  v_old_display  text;
  v_new_username text;
  v_new_display  text;
BEGIN
  -- 1. Not signed in reads the same as "no such group", so the function is not an existence oracle.
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'NO_SUCH_GROUP' USING ERRCODE = '42501';
  END IF;

  -- 2. Lock the group row first: two owners confirming at once must not both win.
  SELECT g.owner_id INTO v_old_owner
    FROM public.groups g
   WHERE g.id = p_group_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NO_SUCH_GROUP' USING ERRCODE = '42501',
      DETAIL = format('{"group_id":"%s"}', p_group_id);
  END IF;

  IF v_old_owner <> v_caller THEN
    RAISE EXCEPTION 'NOT_GROUP_OWNER' USING ERRCODE = '42501',
      DETAIL = format('{"group_id":"%s","caller":"%s"}', p_group_id, v_caller);
  END IF;

  IF p_new_owner_id = v_caller THEN
    RAISE EXCEPTION 'CANNOT_TRANSFER_TO_SELF' USING ERRCODE = '23514',
      DETAIL = format('{"group_id":"%s"}', p_group_id);
  END IF;

  -- 3. The target's account must not be deleted or anonymised.
  IF EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.id = p_new_owner_id AND p.deleted_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'CANNOT_TRANSFER_TO_DELETED_ACCOUNT' USING ERRCODE = '23514',
      DETAIL = format('{"group_id":"%s","user_id":"%s"}', p_group_id, p_new_owner_id);
  END IF;

  -- 4. The target must be an active member right now. Locked, so a departure cannot slip in between
  --    this check and the write below.
  PERFORM 1
     FROM public.group_members gm
    WHERE gm.group_id = p_group_id
      AND gm.user_id = p_new_owner_id
      AND gm.left_at IS NULL
      FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CANNOT_TRANSFER_TO_NON_MEMBER' USING ERRCODE = '23514',
      DETAIL = format('{"group_id":"%s","user_id":"%s"}', p_group_id, p_new_owner_id);
  END IF;

  SELECT p.username, p.display_name INTO v_new_username, v_new_display
    FROM public.profiles p
   WHERE p.id = p_new_owner_id;

  -- The old owner's identity is read here, before the demotion, so the row names both sides without a
  -- later lookup: once they leave the group their profile may not be readable to the remaining members,
  -- and a row that only carries an id cannot say "from <name>".
  SELECT p.username, p.display_name INTO v_old_username, v_old_display
    FROM public.profiles p
   WHERE p.id = v_caller;

  -- 5. The transfer itself. All three writes commit or none do.
  UPDATE public.groups
     SET owner_id = p_new_owner_id
   WHERE id = p_group_id;

  -- Qualified through an alias: the OUT parameter names are the function's return columns, and a bare
  -- `group_id` in here would be ambiguous between the column and the parameter.
  UPDATE public.group_members gm
     SET role = 'owner'
   WHERE gm.group_id = p_group_id
     AND gm.user_id = p_new_owner_id
     AND gm.left_at IS NULL;

  -- The old owner becomes an ordinary member at once: that is what releases CANNOT_DELETE_OWNS_GROUPS
  -- for them, and it keeps the group at exactly one owner.
  UPDATE public.group_members gm
     SET role = 'member'
   WHERE gm.group_id = p_group_id
     AND gm.user_id = v_caller
     AND gm.role = 'owner'
     AND gm.left_at IS NULL;

  -- 6. The record the whole group can see. No notification is written or implied.
  INSERT INTO public.activity_log (group_id, user_id, action, metadata)
  VALUES (
    p_group_id,
    v_caller,
    'ownership_transferred',
    jsonb_build_object(
      'old_owner_id', v_caller,
      'old_owner_username', v_old_username,
      'old_owner_display_name', v_old_display,
      'new_owner_id', p_new_owner_id,
      'new_owner_username', v_new_username,
      'new_owner_display_name', v_new_display
    )
  );

  RETURN QUERY SELECT p_group_id, p_new_owner_id, v_new_username, v_new_display;
END;
$function$;

REVOKE ALL ON FUNCTION public.transfer_group_ownership(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transfer_group_ownership(uuid, uuid) TO authenticated;

-- 2. the picker's data ----------------------------------------------------------------------------
-- The settings screen needs the eligible members in one call, and the app cannot compute "not deleted"
-- from a member list it reads through RLS. Same refusals as the transfer, so the picker and the action
-- cannot disagree about who may call them.
CREATE OR REPLACE FUNCTION public.group_transfer_candidates(p_group_id uuid)
 RETURNS TABLE(id uuid, username text, display_name text, avatar_url text)
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller uuid := auth.uid();
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'NO_SUCH_GROUP' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.groups g WHERE g.id = p_group_id AND g.owner_id = v_caller
  ) THEN
    RAISE EXCEPTION 'NOT_GROUP_OWNER' USING ERRCODE = '42501',
      DETAIL = format('{"group_id":"%s","caller":"%s"}', p_group_id, v_caller);
  END IF;

  RETURN QUERY
  SELECT p.id, p.username, p.display_name, p.avatar_url
    FROM public.group_members gm
    JOIN public.profiles p ON p.id = gm.user_id
   WHERE gm.group_id = p_group_id
     AND gm.left_at IS NULL
     AND gm.user_id <> v_caller
     AND p.deleted_at IS NULL
   ORDER BY coalesce(p.display_name, p.username), p.username;
END;
$function$;

REVOKE ALL ON FUNCTION public.group_transfer_candidates(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.group_transfer_candidates(uuid) TO authenticated;
