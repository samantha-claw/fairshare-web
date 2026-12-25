-- Rollback for 20261224120000_group_description_length (#578).
--
-- Drops the constraint and restores `create_group()` to the definition it had before this migration -
-- the body in `20261212380000_create_group_rpc.sql`, which this migration copied and added one guard
-- to. The schema returns to exactly the state it was in: an unbounded `description` column, and a
-- function that stores whatever it is handed.
--
-- No data is touched in either direction. Descriptions written while the bound was in force are inside
-- it by construction, so the older function accepts them like any other.
--
-- The constraint goes first: a writer that can produce an over-length value must not meet a CHECK
-- still in force, even for the length of one statement.

ALTER TABLE public.groups DROP CONSTRAINT IF EXISTS group_description_length;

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
