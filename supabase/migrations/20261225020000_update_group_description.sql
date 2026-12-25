-- [DB] #576: the group description can be displayed but never edited, so this is the one door.
--
-- WHAT IS TRUE TODAY. `groups.description` is written once, by `create_group`, and by nothing else. The
-- UPDATE policy on `groups` was dropped in `20261217134000_close_client_group_insert_and_dead_policies`,
-- so no client can update the column directly, and there is no RPC that touches it. The settings modal
-- shows the description and offers no control, which is the visible half of the same fact.
--
-- THE POLICY, SAID AS A POLICY RATHER THAN LEFT TO BE INFERRED. Only the group's owner may change the
-- description. That is a product rule living in a database function, and it is declared here so the
-- next reader does not have to infer it from a membership check: membership would be enough to *read*
-- the description, and this is deliberately narrower than that. A member who wants it changed asks the
-- owner. The refusal names the rule, and "not there" and "not yours" give the same answer, so a
-- stranger learns nothing about which group ids exist.
--
-- NORMALIZATION IS `create_group`'s, NOT A SECOND RULE. `create_group` stores
-- `nullif(btrim(coalesce(p_description, '')), '')`; this stores the same expression, so a description
-- can never be set to something the create path would have refused or would have stored differently.
-- The two are separate statements in separate functions rather than one shared helper, and that is a
-- deliberate trade: a shared helper would mean this function depends on another function's signature,
-- and the expression is one line whose drift is visible in a diff. If a third writer appears, that
-- trade is worth revisiting.
--
-- THE BOUND LIVES HERE, NOT ONLY IN THE FORM. `createGroupSchema` and the create form both stop at 500,
-- and `group_description_length` (20261224120000) is the same 500 as a CHECK. A form is not an
-- enforcement point: the function is granted to `authenticated`, so a session can call it directly.
-- The refusal carries the number, so a caller learns the rule from the refusal rather than from a
-- document. It raises `23514`, the code the CHECK raises, and deliberately not the `P0001` that
-- `create_group`'s plain `RAISE EXCEPTION` produces. `23514` is generic on this database and also
-- covers ordinary CHECK violations, so a caller cannot match this refusal by SQLSTATE: the message is
-- what a caller reads, and the UI half surfaces it rather than folding it into a generic failure.
--
-- THE LOCK, AND WHAT IT IS FOR. `FOR UPDATE` on the group row serializes two concurrent updates of the
-- same group. It is not precautionary: without it, both callers can read the same `from` value and
-- both write an `activity_log` row claiming the description changed from a value one of them never
-- saw. The lock makes the logged `from` true, which is the whole point of logging it.
--
-- CLEARING IS ALLOWED, AND LOGGED. `nullif(btrim(...), '')` turns an empty or whitespace-only argument
-- into NULL, so clearing the description is a normal update to NULL rather than a refusal. It writes
-- an activity row like any other change, because a log that records additions and silently drops
-- removals reads later as "this group always had a description".
--
-- WHAT THIS DOES NOT DO. It does not touch any other column, it does not change the CHECK, and it does
-- not add a client policy on `groups`: the RPC is the only door, which is the same shape
-- `change_group_currency` has.

CREATE OR REPLACE FUNCTION public.update_group_description(_group_id uuid, _description text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', pg_temp
AS $function$
DECLARE
  -- The one number, in one place, and it is the same 500 as `create_group`, `createGroupSchema` and
  -- the `group_description_length` CHECK. Changing it is a four-place change and this is one of them.
  c_description_max CONSTANT integer := 500;
  v_uid         uuid := auth.uid();
  v_description text := nullif(btrim(coalesce(_description, '')), '');
  v_group       RECORD;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF _group_id IS NULL THEN
    RAISE EXCEPTION 'group id is required' USING ERRCODE = '22004';
  END IF;

  -- By id alone so "not there" and "not yours" give the same answer, the way `change_group_currency`
  -- does it. The lock is what makes the `from` value this writes into `activity_log` true under two
  -- concurrent updates of the same group.
  SELECT id, owner_id, description INTO v_group
  FROM public.groups WHERE id = _group_id
  FOR UPDATE;

  IF NOT FOUND OR v_group.owner_id <> v_uid THEN
    RAISE EXCEPTION 'Only the group owner can change its description' USING ERRCODE = '42501';
  END IF;

  IF char_length(v_description) > c_description_max THEN
    RAISE EXCEPTION 'Group description is too long.'
      USING ERRCODE = '23514',
            DETAIL = format('the limit is %s characters, this description is %s',
                            c_description_max, char_length(v_description)),
            HINT = 'Trim the description, or clear it by passing an empty value.';
  END IF;

  -- Nothing to do, and nothing to log: an update that stores what is already there is not a change,
  -- and a log row for it would make the history read as more activity than there was.
  IF v_description IS NOT DISTINCT FROM v_group.description THEN
    RETURN;
  END IF;

  UPDATE public.groups SET description = v_description WHERE id = _group_id;

  INSERT INTO public.activity_log (group_id, user_id, action, metadata)
  VALUES (
    _group_id,
    v_uid,
    'group_updated',
    jsonb_build_object('field', 'description', 'from', v_group.description, 'to', v_description)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.update_group_description(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_group_description(uuid, text) TO authenticated;

COMMENT ON FUNCTION public.update_group_description(uuid, text) IS
  '#576: owner-only description update. Normalization matches create_group; the 500 bound is enforced here as well as by the CHECK, because the form is not an enforcement point.';
