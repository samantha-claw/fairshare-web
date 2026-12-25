-- [DB] #652: the functions trim the same characters the client trims, not just spaces.
--
-- WHAT WAS WRONG. `btrim(x)` with one argument strips U+0020 and nothing else. Not a tab, not a
-- newline, not a no-break space, not a byte-order mark - measured on this database, all four survive
-- it. The client's `.trim()` is ECMAScript's, which strips 25 code points. So a description of 500
-- characters with a trailing newline was trimmed to 500 by the form and measured at 501 by
-- `update_group_description`, and the user was refused text the database had already decided was
-- fine. `createGroupSchema` has trimmed since #41, so the disagreement only ever ran one way: the
-- database was the stricter side.
--
-- THE SET IS THE SPEC, NOT A GUESS. The 25 code points below are ECMAScript's WhiteSpace and
-- LineTerminator productions as they apply to `String.prototype.trim`, which is what the browser
-- runs: TAB, LF, VT, FF, CR, SP, NBSP, OGHAM SPACE MARK, EN QUAD through HAIR SPACE, LINE SEPARATOR,
-- PARAGRAPH SEPARATOR, NARROW NBSP, MEDIUM MATHEMATICAL SPACE, IDEOGRAPHIC SPACE, ZWNBSP.
-- `tests/ecmascript-trim.test.ts` walks all 25 against a JavaScript `trim()` and fails if either side
-- drifts, so the set is pinned in two places rather than described in one.
--
-- THE TRAP, WRITTEN DOWN BECAUSE IT IS THE OBVIOUS SIMPLIFICATION. `btrim(x, '[:space:]')` does NOT
-- mean "the whitespace class". The second argument is a literal set of characters, not a regular
-- expression, so that spelling means the seven characters { [ : s p a c e ] } and it trims them off
-- the ends of the value. It passes a test that only checks spaces and silently mangles a name that
-- ends in "s". Do not replace the set below with a POSIX class.
--
-- WHAT THIS CHANGES IN STORED DATA, said plainly. These are trims that change what is stored, not
-- only what is counted: a new write now stores the trimmed value where a trailing tab or NBSP used to
-- be kept, and a re-save through `update_group_description` drops a trailing NBSP that is currently
-- preserved. No existing row is rewritten by this migration.
--
-- SCOPE, DELIBERATELY NARROW: the three length-bounded sites - `create_group`'s name, `create_group`'s
-- description, and `update_group_description`'s description. `create_group`'s currency keeps its plain
-- `btrim` because it is validated against a pinned list rather than measured against a length, and the
-- username and profile trims are a different decision with their own charset rules. Those are
-- untouched, on purpose.

CREATE OR REPLACE FUNCTION public.ecmascript_trim(p_value text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 PARALLEL SAFE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT btrim(coalesce(p_value, ''), E'\u0009\u000A\u000B\u000C\u000D\u0020\u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF');
$function$;

COMMENT ON FUNCTION public.ecmascript_trim(text) IS
  '#652: the 25 code points ECMAScript''s String.prototype.trim removes, so the database and the client trim the same value. btrim(x) alone strips only U+0020.';

REVOKE ALL ON FUNCTION public.ecmascript_trim(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_group(p_name text, p_description text DEFAULT NULL::text, p_currency text DEFAULT 'USD'::text, p_member_ids uuid[] DEFAULT '{}'::uuid[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_caller      uuid := auth.uid();
  v_name        text := public.ecmascript_trim(p_name);
  v_description text := nullif(public.ecmascript_trim(p_description), '');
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

CREATE OR REPLACE FUNCTION public.update_group_description(_group_id uuid, _description text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  -- The one number, in one place, and it is the same 500 as `create_group`, `createGroupSchema` and
  -- the `group_description_length` CHECK. Changing it is a four-place change and this is one of them.
  c_description_max CONSTANT integer := 500;
  v_uid         uuid := auth.uid();
  v_description text := nullif(public.ecmascript_trim(_description), '');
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
