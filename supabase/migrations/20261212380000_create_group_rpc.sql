-- [DB] #40: group creation is one transaction, or it is nothing.
--
-- THE BUG. `hooks/use-create-group.ts` inserts the group, then upserts `group_members` in a second
-- statement. If the second statement fails the first row stays: a group with no membership row is
-- unreachable under RLS - the dashboard lists groups by joining `group_members` and
-- `get_group_details` answers "Not a member of this group" - so the owner has a group they can never
-- open, delete or repair from the UI, and the code still navigates to it.
--
-- WHY IT CANNOT BE `add_member_to_group`. That RPC refuses self-add (Guard 2, 'You cannot add yourself
-- to the group.'), so the owner's own membership row cannot be created through it. `join_group_securely`
-- needs an invite token. And #41 revokes the direct client INSERT on `group_members`. So creation needs
-- its own function, and that is what [API]'s correction on #286 identified.
--
-- WHAT THIS DOES. One SECURITY DEFINER function that inserts the group, the owner's membership row, the
-- friends' membership rows and the `group_created` activity row. A plpgsql function is one transaction,
-- so any raise - a guard, a foreign key, a constraint - rolls the group row back with the rest. That is
-- the property #40 asks for and the reason this cannot be a client-side sequence.
--
-- THE GUARDS, in the order they run, and the message the app maps. 1, 6 and 7 reuse
-- `add_member_to_group`'s wording on purpose, so a user does not meet two vocabularies for one rule.
--   1. no session                                  -> 'Authentication required.'
--   2. blank name                                  -> 'Group name is required.'
--   3. name over 80 characters                     -> 'Group name is too long.'
--   4. currency not ^[A-Z]{3}$                     -> 'Unsupported currency.' (matches groups_currency_code_format)
--   5. more than 50 members after de-duplication   -> 'Too many members.'
--   6. a member who is not an accepted friend      -> 'You can only add your friends to the group.'
--   7. a member whose account is deleted           -> CANNOT_ADD_DELETED_ACCOUNT (assert_account_not_deleted)
-- The caller is dropped from the member list and duplicates are collapsed before guard 5 counts them.
--
-- THE activity_log ROW is `group_created`, with the name and the member count. LEAD's ruling on #40,
-- 2026-12-16: the enum value exists for this and a group appearing with no creation entry is the gap
-- #265's renderer covers. Note what it does NOT change: `trg_log_member_added` already writes one
-- `member_added` row per membership insert, so a creation writes one `group_created` plus that many
-- `member_added` rows, exactly as the client's upsert does today. Removing that noise is a separate
-- decision about the trigger, not something this function should paper over.
--
-- NOT HERE: invite tokens (#34 owns those), notifications (out of scope this sprint by the owner's
-- decision), and any change to `add_member_to_group`.

CREATE OR REPLACE FUNCTION public.create_group(
  p_name        text,
  p_description text   DEFAULT NULL,
  p_currency    text   DEFAULT 'USD',
  p_member_ids  uuid[] DEFAULT '{}'::uuid[]
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller   uuid := auth.uid();
  v_name     text := btrim(coalesce(p_name, ''));
  v_currency text := upper(btrim(coalesce(p_currency, '')));
  v_ids      uuid[];
  v_group_id uuid;
BEGIN
  -- 1
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  -- 2, 3
  IF v_name = '' THEN
    RAISE EXCEPTION 'Group name is required.';
  END IF;
  IF char_length(v_name) > 80 THEN
    RAISE EXCEPTION 'Group name is too long.';
  END IF;

  -- 4
  IF v_currency !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'Unsupported currency.';
  END IF;

  -- The caller is never a "member to add", and duplicates collapse before anything counts them.
  SELECT coalesce(array_agg(DISTINCT x), '{}'::uuid[])
    INTO v_ids
  FROM unnest(coalesce(p_member_ids, '{}'::uuid[])) AS x
  WHERE x IS NOT NULL AND x <> v_caller;

  -- 5
  IF coalesce(array_length(v_ids, 1), 0) > 50 THEN
    RAISE EXCEPTION 'Too many members.';
  END IF;

  -- 6
  IF EXISTS (
    SELECT 1 FROM unnest(v_ids) AS m(id)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.friendships f
      WHERE f.status = 'accepted'
        AND ((f.requester_id = v_caller AND f.receiver_id = m.id)
          OR (f.receiver_id = v_caller AND f.requester_id = m.id))
    )
  ) THEN
    RAISE EXCEPTION 'You can only add your friends to the group.';
  END IF;

  -- 7
  PERFORM public.assert_account_not_deleted(m.id, 'create_group') FROM unnest(v_ids) AS m(id);

  INSERT INTO public.groups (name, description, owner_id, currency)
  VALUES (v_name, nullif(btrim(coalesce(p_description, '')), ''), v_caller, v_currency)
  RETURNING id INTO v_group_id;

  INSERT INTO public.group_members (group_id, user_id, role)
  VALUES (v_group_id, v_caller, 'owner');

  INSERT INTO public.group_members (group_id, user_id, role)
  SELECT v_group_id, m.id, 'member' FROM unnest(v_ids) AS m(id);

  INSERT INTO public.activity_log (group_id, user_id, action, metadata)
  VALUES (v_group_id, v_caller, 'group_created',
          jsonb_build_object('name', v_name,
                             'member_count', 1 + coalesce(array_length(v_ids, 1), 0)));

  RETURN v_group_id;
END;
$function$;

-- Not an RPC for the server key or an anonymous caller: this creates rows on someone's behalf.
REVOKE ALL ON FUNCTION public.create_group(text, text, text, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_group(text, text, text, uuid[]) TO authenticated;
