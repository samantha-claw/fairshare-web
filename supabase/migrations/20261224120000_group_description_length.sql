-- [DB] #578: `groups.description` gets the bound the app already applies in the browser.
--
-- WHAT IS TRUE TODAY. `public.groups.description` is plain `text` with no length CHECK. `groups.name`
-- has one (`group_name_length`, 1..80, tightened in `20261221160000_group_name_max_80.sql` so the
-- column, `create_group`'s refusal and the app's `GROUP_NAME_MAX_LENGTH` agree) and `groups.currency`
-- has two. The description's only bounds are `createGroupSchema` in `lib/validations.ts` (`.max(500)`)
-- and the create form's `maxLength={500}` - both in the browser. `create_group` is granted to
-- `authenticated`, so a session calling it directly stores any length it likes.
--
-- THE AUDIT, BEFORE PROPOSING ANYTHING. Dev Copy, read-only, counts and lengths only: 13 groups, 8
-- with a description, 0 over 500 characters, longest 16. So the constraint validates cleanly there,
-- which is the reason to have looked before writing it rather than after. Production was not queried
-- and is unknown to this file.
--
-- THE AUTHORITY. A Dev-only schema migration under the standing Dev delegation: Mustafa's instruction
-- to follow LEAD, and LEAD's written decision in the Coordination issue that a Dev migration may go
-- ahead after backup, review and CI. This file is schema-only. It writes no row, updates no row and
-- deletes no row: every Dev group already satisfies the bound, so VALIDATE has nothing to modify, and
-- the deployment touches no user data. Anything that would need a row changed is out of scope here
-- and needs Mustafa's direct agreement, whatever the delegation says.
--
-- EVERY WRITER, AND WHAT EACH ONE SEES AFTERWARDS.
--   1. `create_group` is the only writer of the column. Since #576 there is no other door at all: no
--      RPC updates a group's name or description, and the UPDATE policy on `groups` was dropped in
--      `20261217134000_close_client_group_insert_and_dead_policies.sql`. The function now refuses a
--      description over 500 with 'Group description is too long.', beside the name refusal, so the
--      client gets a sentence instead of a bare 23514 from the CHECK. The value is normalised once,
--      into `v_description`, so the guard and the INSERT cannot disagree about what is being stored.
--   2. A direct PostgREST write over the bound: 23514 instead of a silently stored value. That is the
--      point of the file, and it is a property of the column rather than of one code path.
--   3. Service role and migrations: the constraint applies to them too.
--
-- A VALUE THE FORM ACCEPTS IS NEVER REFUSED HERE. `createGroupSchema` counts UTF-16 code units and
-- `char_length` counts code points, and the first is never smaller than the second for the same
-- string, so the schema is at least as strict as this constraint. The two can disagree only in the
-- direction that refuses earlier.
--
-- THE GUARD NUMBER. The description bound is guard 3b, not a new number: it runs with the name check,
-- both are text bounds on the same INSERT, and numbering it this way leaves the guard list in
-- `20261212380000_create_group_rpc.sql`'s header matching the guards that file lists.
--
-- ORDER INSIDE THE FILE. The writer is replaced first, then the DO block, then the constraint. All run
-- in one transaction, so there is never a moment where a CHECK is in force over a writer that could
-- violate it. `NOT VALID` then `VALIDATE` keeps the validating scan a separate, named step instead of
-- holding the lock through one statement, and makes the validation result readable on its own.
--
-- WHAT THIS DOES NOT DO. No backfill, no UPDATE, no truncation, no RLS change, no new function, and
-- nothing about displaying the field (#474) or editing it (#576). A row already stored over the bound
-- cannot exist on Dev (the audit found none); if one ever did, the DO block below refuses before
-- anything is changed, and VALIDATE would fail loudly rather than truncate it.
--
-- ROLLBACK. `supabase/rollback/20261224120000_group_description_length.rollback.sql` drops the
-- constraint and restores `create_group` to the body in `20261212380000`. No data is involved either
-- way.

-- ── The writer refuses over-length text before the constraint exists ─────────────────────────────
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
  v_caller      uuid := auth.uid();
  v_name        text := btrim(coalesce(p_name, ''));
  v_description text := nullif(btrim(coalesce(p_description, '')), '');
  v_currency    text := upper(btrim(coalesce(p_currency, '')));
  v_ids         uuid[];
  v_group_id    uuid;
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

  -- 3b
  IF char_length(v_description) > 500 THEN
    RAISE EXCEPTION 'Group description is too long.';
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
  VALUES (v_name, v_description, v_caller, v_currency)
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

-- ── Refuse, rather than truncate, if a row already breaks the bound ──────────────────────────────
DO $$
DECLARE
  v_too_long integer;
  v_longest  integer;
BEGIN
  SELECT count(*), max(char_length(description))
    INTO v_too_long, v_longest
  FROM public.groups
  WHERE char_length(description) > 500;

  IF v_too_long > 0 THEN
    RAISE EXCEPTION
      'refusing to add the group-description limit: % group(s) already hold a description longer than 500 characters (longest is %)',
      v_too_long, v_longest
      USING HINT = 'Nothing has been changed. Those descriptions keep their length until their owner decides what they should become; this migration does not truncate or rewrite an existing group.';
  END IF;
END $$;

-- ── The column comes up to the app's limit ──────────────────────────────────────────────────────
ALTER TABLE public.groups
  ADD CONSTRAINT group_description_length
  CHECK (description IS NULL OR char_length(description) <= 500) NOT VALID;

ALTER TABLE public.groups VALIDATE CONSTRAINT group_description_length;

COMMENT ON CONSTRAINT group_description_length ON public.groups IS
  '#578: at most 500 characters, matching create_group''s refusal above 500 and createGroupSchema in lib/validations.ts (and the create form''s maxLength). Changing this number is a three-place change: this constraint, the function, and the schema.';
